/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from "crypto";
import { isValidObjectId } from "mongoose";
import { sanitizeAttribution, IMarketingAttribution } from "../marketing/marketing.attribution";
import { Order } from "./order.model";
import { Food } from "../food/food.model";
import { User } from "../user/user.model";
import { Region } from "../region/region.model";
import { Branch } from "../branch/branch.model";
import { Settings } from "../settings/settings.model";
import { FoodService } from "../food/food.service";
import { CouponService } from "../coupon/coupon.service";
import { isAdminRole } from "../../middlewares/auth";
import { chargeFromRegion, assertDeliverableRegion } from "./delivery.config";
import {
  riderCommissionFor,
  cashCollectedFor,
  settlementTotals,
  normaliseDateKey,
  orderSettlementDate,
  isSnapshotted,
} from "./settlement.config";
import {
  IChatMessage,
  OrderStatus,
  ORDER_STATUSES,
  AWAITING_PAYMENT,
  NON_LIVE_STATUSES,
} from "./order.interface";

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Resolve client-selected add-ons exclusively against the Food document's stored add-on catalog.
 * Client-supplied prices are ignored so negative or zeroed add-on prices cannot tamper with totals.
 */
export const resolveVerifiedAddons = (
  foodName: string,
  foodAddons: any[] | undefined,
  rawSelectedAddons: any[] | undefined,
): { addons: Array<{ name: string; price: number; group?: string; image?: string }>; addonsTotal: number } => {
  if (!Array.isArray(rawSelectedAddons) || rawSelectedAddons.length === 0) {
    return { addons: [], addonsTotal: 0 };
  }

  const catalog = Array.isArray(foodAddons) ? foodAddons : [];
  const addonByName = new Map<string, any>();
  for (const item of catalog) {
    const key = String(item?.name || "").trim().toLowerCase();
    if (key && !addonByName.has(key)) {
      addonByName.set(key, item);
    }
  }

  const seen = new Set<string>();
  const verified: Array<{ name: string; price: number; group?: string; image?: string }> = [];
  let addonsTotal = 0;

  for (const rawAddon of rawSelectedAddons) {
    const rawName = String(rawAddon?.name || "").trim();
    if (!rawName) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;

    const matched = addonByName.get(key);
    if (!matched) {
      const err: any = new Error(`Selected add-on "${rawName}" is not available for "${foodName}".`);
      err.status = 400;
      throw err;
    }

    seen.add(key);
    const verifiedPrice = Math.max(0, round2(Number(matched.price) || 0));
    addonsTotal = round2(addonsTotal + verifiedPrice);
    verified.push({
      name: String(matched.name || rawName).trim(),
      price: verifiedPrice,
      ...(matched.group ? { group: String(matched.group) } : {}),
      ...(matched.image ? { image: String(matched.image) } : {}),
    });
  }

  return { addons: verified, addonsTotal };
};

// ── Projection for order LIST endpoints ────────────────────────────────────
const LIST_PROJECTION = "-chatHistory -items.image";

// ── `id` normalisation for .lean() reads ───────────────────────────────────
const withId = <T extends { _id?: unknown }>(doc: T | null): T | null =>
  doc ? ({ ...doc, id: String(doc._id) } as T) : null;

const withIds = <T extends { _id?: unknown }>(docs: T[]): T[] =>
  docs.map((d) => ({ ...d, id: String(d._id) }) as T);

type CreateItem = {
  id: number;
  quantity: number;
  selectedSize?: string | null;
  selectedAddons?: Array<{ name: string; price: number }>;
  offerType?: string | null;
  promoCode?: string | null;
  originalPrice?: number;
  price?: number;
  discountPct?: number;
  discountAmount?: number;
  discountType?: string | null;
  branchId?: number;
};
type CreatePayload = {
  items: CreateItem[];
  couponCode?: string;
  pointsToRedeem?: number;
  deliveryArea?: string;
  deliveryAddress?: string;
  deliveryPhone?: string;
  regionId: number;
  branchId?: number;
  paymentMethod?: string;
  orderType?: 'delivery' | 'pickup';
  expectedPickupTime?: string;
  pickupBranchId?: number;
  pickupBranchName?: string;
  attribution?: IMarketingAttribution;
  marketingEventId?: string;
};

// লয়্যালটি — বিলের ৳100 এ 5 পয়েন্ট
const pointsForSubtotal = (subtotal: number) =>
  Math.floor((Number(subtotal) || 0) / 100) * 5;

// 🎯 Restock helper when order fails or is rejected
export const restockOrderItems = async (items: any[]) => {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (item?.id) {
      await Food.updateOne(
        { id: Number(item.id), stock: { $ne: null } },
        { $inc: { stock: Number(item.quantity) || 1 }, $set: { isAvailable: true } }
      ).catch(() => {});
    }
  }
};

// ── Helper to build robust MongoDB filter for Restaurant Manager branches (covers new & legacy orders) ──
const buildManagerBranchFilter = async (assignedBranches?: number[]) => {
  if (!Array.isArray(assignedBranches) || assignedBranches.length === 0) {
    return null;
  }

  const branchNumbers = assignedBranches.map(Number).filter((n) => Number.isFinite(n));
  const branchStrings = branchNumbers.map(String);
  const allBranchKeys = [...branchNumbers, ...branchStrings];

  const orConditions: any[] = [
    { branchId: { $in: allBranchKeys } },
    { pickupBranchId: { $in: allBranchKeys } },
  ];

  try {
    const branchDocs = await Branch.find({
      $or: [{ id: { $in: branchNumbers } }, { _id: { $in: branchNumbers } }],
    }).lean();

    for (const b of branchDocs) {
      if (b.name) {
        const fullName = b.name.trim();
        const escapedFull = fullName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

        // 1. Full name match (case-insensitive substring)
        orConditions.push(
          { pickupBranchName: { $regex: new RegExp(escapedFull, "i") } },
          { "user.pickArea": { $regex: new RegExp(escapedFull, "i") } },
          { "user.address": { $regex: new RegExp(escapedFull, "i") } },
          { deliveryAddress: { $regex: new RegExp(escapedFull, "i") } },
          { deliveryArea: { $regex: new RegExp(escapedFull, "i") } }
        );

        // 2. Significant clean name match (e.g. "Marina Capella" from "Marina Capella Barcode")
        const cleanWords = fullName
          .replace(/barcode|restaurant|cafe|group/gi, "")
          .trim();
        if (cleanWords.length >= 3) {
          const escapedClean = cleanWords.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          orConditions.push(
            { pickupBranchName: { $regex: new RegExp(escapedClean, "i") } },
            { "user.pickArea": { $regex: new RegExp(escapedClean, "i") } },
            { "user.address": { $regex: new RegExp(escapedClean, "i") } }
          );
        }
      }

      if (Array.isArray(b.deliveryZones) && b.deliveryZones.length > 0) {
        const zoneNames = b.deliveryZones.map((z: any) => z.name).filter(Boolean);
        for (const zn of zoneNames) {
          const escapedZone = String(zn).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (escapedZone) {
            orConditions.push({ deliveryArea: { $regex: new RegExp(escapedZone, "i") } });
          }
        }
      }

      if (b.regionId) {
        orConditions.push({ regionId: Number(b.regionId) });
      }
    }
  } catch (err) {
    console.error("Error querying branch docs for manager order filter:", err);
  }

  return { $or: orConditions };
};

// 🎯 পেন্ডিং কাউন্ট সার্ভিস (অনলাইন আনপেইড অর্ডার এখানে কাউন্ট হবে না)
const getPendingCountService = async (assignedBranches?: number[], isManager?: boolean) => {
  const filter: any = {
    status: {
      $in: ["Placed", "Pending", "PLACED", "PENDING"],
    },
    $or: [
      { paymentMethod: "cod" },
      { paymentStatus: "Paid" },
      { paymentMethod: { $exists: false } },
    ],
  };

  if (isManager) {
    const managerFilter = await buildManagerBranchFilter(assignedBranches);
    if (!managerFilter) return 0;
    Object.assign(filter, managerFilter);
  }

  return Order.countDocuments(filter);
};

// ── POST /orders ──
const createOrderService = async (userId: string, payload: CreatePayload) => {
  const user = await User.findById(userId);
  if (!user) {
    const err: any = new Error("User not found");
    err.status = 401;
    throw err;
  }

  const siteSettings = await Settings.findOne({}).lean();
  const isPickupOrder = payload.orderType === "pickup";

  if (isPickupOrder && !siteSettings?.selfPickupEnabled) {
    const err: any = new Error("Self-Pickup is currently disabled. Please place a Home Delivery order.");
    err.status = 400;
    throw err;
  }

  const regionId = Number(payload.regionId);
  let region: any = null;

  if (!isPickupOrder) {
    if (!regionId || regionId <= 0) {
      const err: any = new Error("Please select your delivery region.");
      err.status = 400;
      throw err;
    }
    region = await Region.findOne({ id: regionId });
    if (!region) {
      const err: any = new Error("Selected region is not available.");
      err.status = 400;
      throw err;
    }
  } else if (regionId > 0) {
    region = await Region.findOne({ id: regionId });
  }

  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    const err: any = new Error("Order must contain at least one item.");
    err.status = 400;
    throw err;
  }

  const deliveryPhone = (payload.deliveryPhone ?? user.phone ?? "")
    .toString()
    .trim();
  const deliveryAddress = (payload.deliveryAddress ?? user.address ?? "")
    .toString()
    .trim();
  const deliveryArea = (payload.deliveryArea ?? user.pickArea ?? "")
    .toString()
    .trim();

  if (!isPickupOrder) {
    assertDeliverableRegion(region, deliveryArea);
  }

  const foodIds = payload.items
    .map((raw) => Number(raw.id))
    .filter((id) => Number.isFinite(id));
  const foodDocs = await Food.find({ id: { $in: foodIds } });
  const foodById = new Map(foodDocs.map((f) => [f.id, f]));

  const reservedStocks: Array<{ id: number; qty: number }> = [];
  let claimedCouponCode = "";
  let deductedPoints = 0;

  try {
    const lineItems: any[] = [];
    let subtotal = 0;
    for (const raw of payload.items) {
      const qty = Number(raw.quantity);
      if (!qty || qty < 1) {
        const err: any = new Error("Invalid item quantity.");
        err.status = 400;
        throw err;
      }
      const food = foodById.get(Number(raw.id));
      if (!food) {
        const err: any = new Error(`Food not found (id ${raw.id}).`);
        err.status = 400;
        throw err;
      }

      if (food.isAvailable === false) {
        const err: any = new Error(`"${food.name}" is currently unavailable or sold out.`);
        err.status = 400;
        throw err;
      }

      // 🔒 Atomic stock verification & deduction for flash sales / limited inventory
      if ((food as any).stock !== undefined && (food as any).stock !== null) {
        const updatedFood = await Food.findOneAndUpdate(
          { id: food.id, isAvailable: true, $or: [{ stock: null }, { stock: { $gte: qty } }] },
          { $inc: { stock: -qty } },
          { new: true }
        );
        if (!updatedFood) {
          const err: any = new Error(`Sorry, "${food.name}" does not have enough stock available.`);
          err.status = 400;
          throw err;
        }
        if (updatedFood.stock !== null && updatedFood.stock !== undefined && updatedFood.stock <= 0) {
          await Food.updateOne({ id: food.id }, { $set: { isAvailable: false, stock: 0 } });
        }
        reservedStocks.push({ id: food.id, qty });
      }

    const baseUnitPrice = round2(
      FoodService.getUnitPrice(food, payload.branchId, raw.selectedSize)
    );

    let foodOfferType = (food as any).offerType || "none";

    let foodOriginalPrice =
      Number((food as any).originalPrice) ||
      Number((food as any).oldPrice) ||
      Number(food.price) ||
      baseUnitPrice;

    let unitPrice = baseUnitPrice;
    let computedDiscountAmount = 0;

    const now = new Date();
    const isExpired = (food as any).discountEndDate && new Date((food as any).discountEndDate) < now;
    const isNotStarted = (food as any).discountStartDate && new Date((food as any).discountStartDate) > now;
    const isDiscountActive = !isExpired && !isNotStarted;

    if (!isDiscountActive) {
      foodOfferType = "none";
    }

    if (
      isDiscountActive &&
      (food as any).discountType === "flat" &&
      Number((food as any).discountAmount) > 0
    ) {
      computedDiscountAmount = Number((food as any).discountAmount);
      unitPrice = Math.max(0, foodOriginalPrice - computedDiscountAmount);
    } else if (
      isDiscountActive &&
      (food as any).discountType === "percent" &&
      Number((food as any).discountPct) > 0
    ) {
      computedDiscountAmount = round2(
        (foodOriginalPrice * Number((food as any).discountPct)) / 100,
      );
      unitPrice = Math.max(0, foodOriginalPrice - computedDiscountAmount);
    } else {
      unitPrice = baseUnitPrice;
      if (isDiscountActive && baseUnitPrice < foodOriginalPrice) {
        computedDiscountAmount = round2(foodOriginalPrice - unitPrice);
      } else {
        foodOriginalPrice = baseUnitPrice;
      }
    }

    let paidQty = qty;
    if (foodOfferType === "bogo_1g1") {
      paidQty = Math.ceil(qty / 2);
    } else if (foodOfferType === "bogo_1g2") {
      paidQty = Math.ceil(qty / 3);
    }

    // 🎯 এড-অনস প্রাইস সার্ভার-সাইড ডাটাবেস থেকে ভেরিফাই করা হলো (client price উপেক্ষা)
    const { addons: verifiedAddons, addonsTotal } = resolveVerifiedAddons(
      food.name,
      (food as any).addons,
      raw.selectedAddons,
    );

    unitPrice = Math.max(0, round2(unitPrice));
    const effectiveUnitPrice = Math.max(0, round2(unitPrice + addonsTotal));
    const effectiveOriginalPrice = Math.max(effectiveUnitPrice, round2(foodOriginalPrice + addonsTotal));

    subtotal += effectiveUnitPrice * paidQty;

    const hasDiscount =
      computedDiscountAmount > 0 || (foodOfferType && foodOfferType !== "none");

    lineItems.push({
      id: food.id,
      name: food.name,
      category: food.category,
      price: effectiveUnitPrice,
      quantity: qty,
      image: food.image,
      selectedSize: raw.selectedSize || null,
      selectedAddons: verifiedAddons,
      offerType: foodOfferType && foodOfferType !== "none" ? foodOfferType : null,
      promoCode: (food as any).promoCode || null,
      originalPrice: effectiveOriginalPrice,
      discountPct: hasDiscount
        ? Number((food as any).discountPct) ||
          (computedDiscountAmount > 0 && foodOriginalPrice > 0
            ? round2((computedDiscountAmount / foodOriginalPrice) * 100)
            : 0)
        : 0,
      discountAmount: hasDiscount
        ? computedDiscountAmount || Number((food as any).discountAmount) || 0
        : 0,
      discountType: (food as any).discountType || null,
      discountDescription: hasDiscount
        ? (food as any).discountDescription || "SPECIAL DISCOUNT"
        : null,
    });
  }
  subtotal = Math.max(0, round2(subtotal));

  let discount = 0;
  let couponCode = "";
  if (payload.couponCode && payload.couponCode.trim()) {
    const coupon = await CouponService.claimCouponUsageService(
      payload.couponCode,
      subtotal,
      deliveryPhone,
    );
    discount =
      coupon.discountType === "flat"
        ? round2(Math.min(Math.max(0, Number(coupon.discountAmount) || 0), subtotal))
        : round2((subtotal * Math.min(100, Math.max(0, Number(coupon.discountPct) || 0))) / 100);
    discount = Math.min(subtotal, Math.max(0, discount));
    couponCode = coupon.code;
    claimedCouponCode = coupon.code;
  }

  // 🚚 Evaluate Settings (Free Delivery Campaign & Loyalty Redemption)
  let pointsRedeemed = 0;
  const isRedemptionEnabled = Boolean(siteSettings?.loyaltyRedemptionEnabled);
  const requestedPts = Math.max(
    0,
    Math.floor(Number(payload.pointsToRedeem) || 0),
  );
  if (isRedemptionEnabled && requestedPts > 0) {
    const available = Math.max(0, Math.floor(Number(user.points) || 0));
    const maxByBill = Math.max(0, Math.floor(subtotal - discount));
    pointsRedeemed = Math.min(requestedPts, available, maxByBill);
    if (pointsRedeemed > 0) {
      const deductedUser = await User.findOneAndUpdate(
        { _id: user._id, points: { $gte: pointsRedeemed } },
        { $inc: { points: -pointsRedeemed } },
        { new: true },
      );
      if (!deductedUser) {
        const err: any = new Error("Insufficient loyalty points balance.");
        err.status = 400;
        throw err;
      }
      deductedPoints = pointsRedeemed;
    }
  }

  // 🚚 Evaluate Free Delivery Campaign (Mandatory Min Order + Scope Check)
  let isFreeDelivery = false;

  if (siteSettings?.freeDeliveryEnabled) {
    const min = Number(siteSettings.freeDeliveryMinOrder) || 0;
    const isMinMet = min > 0 ? subtotal >= min : true;

    if (isMinMet) {
      const scope = siteSettings.freeDeliveryScope || "all";
      if (scope === "all" || scope === "min_amount") {
        isFreeDelivery = true;
      } else if (scope === "categories") {
        const targetCategories = (siteSettings.freeDeliveryCategories || []).map((c: string) =>
          String(c).trim().toLowerCase(),
        );
        if (targetCategories.length > 0) {
          const foodIds = lineItems.map((item) => item.id);
          const foodsInOrder = await Food.find({
            $or: [{ id: { $in: foodIds } }, { _id: { $in: foodIds.filter((id) => isValidObjectId(id)) } }],
          })
            .select("id category")
            .lean();
          const foodCategories = foodsInOrder.map((f: any) =>
            String(f.category || "").trim().toLowerCase(),
          );
          isFreeDelivery = foodCategories.some((cat: string) =>
            targetCategories.includes(cat),
          );
        } else {
          isFreeDelivery = true;
        }
      } else if (scope === "dishes") {
        const targetIds = (siteSettings.freeDeliveryDishIds || []).map(Number);
        if (targetIds.length > 0) {
          isFreeDelivery = lineItems.some((item) =>
            targetIds.includes(Number(item.id)),
          );
        } else {
          isFreeDelivery = true;
        }
      } else if (scope === "areas") {
        const targetAreas = (siteSettings.freeDeliveryAreas || []).map((a: string) =>
          String(a).trim().toLowerCase(),
        );
        if (targetAreas.length > 0) {
          const areaStr = String(deliveryArea || "").trim().toLowerCase();
          isFreeDelivery = targetAreas.includes(areaStr);
        } else {
          isFreeDelivery = true;
        }
      }
    }
  }

  const isPickup = payload.orderType === "pickup";
  const standardDeliveryCharge = isPickup ? 0 : Math.max(0, round2(chargeFromRegion(region, deliveryArea)));
  const deliveryCharge = (isFreeDelivery || isPickup) ? 0 : standardDeliveryCharge;
  const total = Math.max(0, round2(subtotal - discount - pointsRedeemed + deliveryCharge));

  const isOnlinePayment = (payload.paymentMethod || "cod") !== "cod";

  const initialMessage: IChatMessage = {
    sender: "admin",
    senderName: "Barcode Admin",
    text: isOnlinePayment
      ? "We are holding your order. It will be confirmed as soon as your online payment goes through."
      : isPickup
      ? "Thank you for your pickup order! We are reviewing it and will notify you when it's ready for collection."
      : "Thank you for your order! We are reviewing it and will begin preparation shortly.",
    timestamp: new Date(),
  };

  const order = await Order.create({
    user: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      phone: deliveryPhone,
      pickArea: isPickup ? (payload.pickupBranchName || "Self Pickup") : deliveryArea,
      address: isPickup ? `Self Pickup at ${payload.pickupBranchName || "Selected Branch"}` : deliveryAddress,
    },
    items: lineItems,
    subtotal,
    discount,
    pointsRedeemed,
    pointsEarned: 0,
    deliveryArea: isPickup ? (payload.pickupBranchName || "Self Pickup") : deliveryArea,
    deliveryCharge,
    total,
    couponCode,
    status: isOnlinePayment ? AWAITING_PAYMENT : "Placed",
    orderType: isPickup ? "pickup" : "delivery",
    expectedPickupTime: payload.expectedPickupTime || "",
    pickupBranchId: payload.pickupBranchId ? (Number(payload.pickupBranchId) || payload.pickupBranchId) : null,
    pickupBranchName: payload.pickupBranchName || "",
    regionId,
    branchId: payload.branchId ? (Number(payload.branchId) || payload.branchId) : (payload.pickupBranchId ? (Number(payload.pickupBranchId) || payload.pickupBranchId) : null),
    paymentMethod: payload.paymentMethod || "cod",
    paymentStatus: "Pending",
    transactionId: "",
    chatHistory: [initialMessage],
    attribution: sanitizeAttribution(payload.attribution),
    marketingEventId:
      (typeof payload.marketingEventId === "string" && payload.marketingEventId.trim()) ||
      `ord_${crypto.randomUUID()}`,
  });

  const profileFill: Record<string, string> = {};
  if (!String(user.phone || "").trim() && deliveryPhone)
    profileFill.phone = deliveryPhone;
  if (!isPickup && !String(user.pickArea || "").trim() && deliveryArea && !deliveryArea.toLowerCase().includes("self pickup"))
    profileFill.pickArea = deliveryArea;
  if (!isPickup && !String(user.address || "").trim() && deliveryAddress && !deliveryAddress.toLowerCase().includes("self pickup"))
    profileFill.address = deliveryAddress;
  if (Object.keys(profileFill).length > 0) {
    await User.updateOne({ _id: user._id }, { $set: profileFill });
  }

    return order;
  } catch (err) {
    // 🔄 Rollback reserved stock, claimed coupon, and deducted loyalty points if order creation fails
    for (const res of reservedStocks) {
      await Food.updateOne(
        { id: res.id, stock: { $ne: null } },
        { $inc: { stock: res.qty }, $set: { isAvailable: true } }
      ).catch(() => {});
    }
    if (claimedCouponCode) {
      await CouponService.rollbackCouponUsageService(claimedCouponCode, deliveryPhone).catch(() => {});
    }
    if (deductedPoints > 0) {
      await User.updateOne({ _id: user._id }, { $inc: { points: deductedPoints } }).catch(() => {});
    }
    throw err;
  }
};

// ── GET /orders (Admin) ──
const getAllOrdersService = async (
  active?: boolean,
  limit?: number,
  page: number = 1,
  assignedBranches?: number[],
  isManager?: boolean,
) => {
  // 🔒 অনলাইন অর্ডারে টাকা পাওয়ার আগ পর্যন্ত (বা ক্যানসেল/ফেল করলে) অ্যাডমিন কিউতে কোনোভাবেই আসবে না
  const filter: any = {
    status: { $nin: NON_LIVE_STATUSES },
    $or: [
      { paymentMethod: "cod" },
      { paymentStatus: "Paid" },
      { paymentStatus: "Refunded" },
      { paymentMethod: { $exists: false } },
    ],
  };
  
  if (active === true) {
    filter.status = { $nin: [...NON_LIVE_STATUSES, "Delivered", "Rejected"] };
  }

  if (isManager) {
    const managerFilter = await buildManagerBranchFilter(assignedBranches);
    if (!managerFilter) return [];
    Object.assign(filter, managerFilter);
  }

  let query = Order.find(filter)
    .select(LIST_PROJECTION)
    .sort({ createdAt: -1 });

  if (limit && limit > 0) {
    query = query.limit(limit).skip((page - 1) * limit);
  }

  return withIds(await query.lean());
};

const getOrdersForUserService = async (
  userId: string,
  active?: boolean,
  limit?: number,
  page: number = 1,
) => {
  const filter: any = { "user.id": userId };
  if (active === true) filter.status = { $nin: ["Delivered", "Rejected", "Cancelled"] };

  let query = Order.find(filter)
    .select(LIST_PROJECTION)
    .sort({ createdAt: -1 });

  if (limit && limit > 0) {
    query = query.limit(limit).skip((page - 1) * limit);
  }

  return withIds(await query.lean());
};

const getOrdersForRiderService = async (
  riderId: string,
  active?: boolean,
  limit?: number,
  page: number = 1,
) => {
  const filter: any = {
    orderType: { $ne: 'pickup' },
    $or: [
      { riderId: riderId },
      { riderId: isValidObjectId(riderId) ? riderId : null }
    ]
  };
  
  if (active === true) filter.status = { $nin: ["Delivered", "Rejected", "Cancelled"] };

  let query = Order.find(filter)
    .select(LIST_PROJECTION)
    .sort({ createdAt: -1 });

  if (limit && limit > 0) {
    query = query.limit(limit).skip((page - 1) * limit);
  }

  return withIds(await query.lean());
};

const getOrderByIdService = async (id: string) => {
  if (!isValidObjectId(id)) return null;
  return withId(await Order.findById(id).lean());
};

const syncRiderAvailability = async (riderId?: string | null) => {
  if (!riderId || !isValidObjectId(riderId)) return;
  const activeCount = await Order.countDocuments({
    riderId,
    riderAcceptStatus: "accepted",
    status: { $nin: ["Delivered", "Rejected", "Cancelled"] },
  });
  await User.updateOne(
    { _id: riderId, role: "rider" },
    { $set: { riderStatus: activeCount > 0 ? "Busy" : "Available" } },
  );
};

const LEGACY_MAP: Record<string, OrderStatus> = {
  "pick order": "Placed",
  "ready to cook": "Preparing",
  "ready to pick": "Ready to Pick",
  "on the way": "Out for Delivery",
  "order handover": "Delivered",
};

const updateOrderStatusService = async (
  id: string, 
  rawStatus: string, 
  riderAcceptStatus?: string,
  options?: { rejectionReason?: string; actorId?: string }
) => {
  if (!isValidObjectId(id)) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }
  const order = await Order.findById(id);
  if (!order) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }
  const oldStatus = order.status;

  if (riderAcceptStatus) {
    order.riderAcceptStatus = riderAcceptStatus as any;
  }

  // 🎯 FIX: ইনপুট কেস-ইনসেন্সিটিভভাবে আসল ORDER_STATUSES এর সাথে ম্যাচ করা
  const cleanInput = (rawStatus || "").trim().toLowerCase();
  
  let matchedStatus: OrderStatus | undefined;
  if (LEGACY_MAP[cleanInput]) {
    matchedStatus = LEGACY_MAP[cleanInput];
  } else {
    matchedStatus = ORDER_STATUSES.find(
      (s) => s.toLowerCase() === cleanInput
    );
  }

  if (!matchedStatus) {
    const err: any = new Error(`Invalid status "${rawStatus}".`);
    err.status = 400;
    throw err;
  }

  const newStatus = matchedStatus;

  // 🛡️ Online Payment Guard: Unpaid online orders cannot be accepted or dispatched
  const isOnlineUnpaid = (order.paymentMethod || "cod") !== "cod" && order.paymentStatus !== "Paid";
  if (
    isOnlineUnpaid &&
    (newStatus === "Accepted" ||
      newStatus === "Preparing" ||
      newStatus === "Out for Delivery" ||
      newStatus === "Delivered" ||
      newStatus === "Ready to Pick")
  ) {
    const err: any = new Error(
      `Cannot update unpaid online order to "${newStatus}". Payment status is "${order.paymentStatus || 'Pending'}". Payment must be "Paid" first.`
    );
    err.status = 400;
    throw err;
  }

  // 🛡️ Terminal Status Protection: Delivered & Rejected orders are final
  if (oldStatus === "Delivered" && newStatus !== "Delivered") {
    const err: any = new Error("Delivered orders are final and cannot be reverted.");
    err.status = 400;
    throw err;
  }

  if (oldStatus === "Rejected" && newStatus !== "Rejected") {
    const err: any = new Error("Rejected orders are final and cannot be reverted.");
    err.status = 400;
    throw err;
  }

  const isPickupOrderInUpdate = order.orderType
    ? order.orderType === "pickup"
    : Boolean(order.pickupBranchId || order.pickupBranchName || order.deliveryArea === "Self Pickup");

  if (!isPickupOrderInUpdate && (newStatus === "Out for Delivery" || newStatus === "Delivered")) {
    if (!order.riderId || (order.riderAcceptStatus || "").toLowerCase() !== "accepted") {
      const err: any = new Error(
        "Assign and confirm a rider before marking this order out for delivery or delivered.",
      );
      err.status = 400;
      throw err;
    }
  }

  order.status = newStatus;

  if (newStatus === "Delivered" && !order.deliveredAt) {
    if (!order.riderEmploymentType && order.riderId && isValidObjectId(order.riderId)) {
      const assignedRider = await User.findById(order.riderId).lean();
      if (assignedRider) {
        order.riderEmploymentType = assignedRider.employmentType || 'permanent';
        order.riderCommissionRate = assignedRider.employmentType === 'freelance' ? (assignedRider.commissionRate || 15) : 0;
      }
    }
    order.deliveredAt = new Date();
    order.riderCommission = isPickupOrderInUpdate ? 0 : riderCommissionFor(order);
    order.cashCollected = isPickupOrderInUpdate ? 0 : cashCollectedFor(order);
  }

  if (
    newStatus === "Delivered" &&
    oldStatus !== "Delivered" &&
    !order.pointsEarned
  ) {
    const earned = pointsForSubtotal(order.subtotal);
    if (earned > 0) {
      order.pointsEarned = earned;
      await User.findByIdAndUpdate(order.user.id, { $inc: { points: earned } });
    }
  }

  if (
    newStatus === "Rejected" &&
    oldStatus !== "Rejected"
  ) {
    const cleanReason = String(options?.rejectionReason || "").trim();
    if (cleanReason) {
      order.rejectionReason = cleanReason;
    }
    order.rejectedAt = new Date();
    order.rejectedBy = options?.actorId ? String(options.actorId) : null;

    await restockOrderItems(order.items);
    if ((order.pointsRedeemed || 0) > 0) {
      await User.findByIdAndUpdate(order.user.id, {
        $inc: { points: order.pointsRedeemed },
      });
    }
    if (order.couponCode) {
      try {
        await CouponService.rollbackCouponUsageService(
          order.couponCode,
          order.user?.phone
        );
      } catch (err) {
        console.error("Failed to rollback coupon on order cancellation:", err);
      }
    }
  }

  const riderName = order.riderName || "Your rider";
  let text = `Order status updated to: ${newStatus}`;
  let sender = "admin";
  let senderName = "System";
  if (newStatus === "Accepted") {
    text =
      "Your order has been accepted! Kitchen preparation will begin shortly.";
    senderName = "Barcode Admin";
  } else if (newStatus === "Rejected") {
    const cleanReason = String(options?.rejectionReason || "").trim();
    text = cleanReason
      ? `We regret to inform you that your order has been rejected. Reason: ${cleanReason}`
      : "We regret to inform you that your order has been rejected.";
    senderName = "Barcode Admin";
  } else if (newStatus === "Preparing") {
    text = "Chef is now preparing your delicious food!";
    senderName = "Barcode Kitchen";
  } else if (newStatus === "Ready to Pick") {
    text = isPickupOrderInUpdate
      ? "Your order is ready for pickup! Please collect it from the branch counter."
      : "Food is ready and waiting for courier pickup!";
    senderName = "Barcode Kitchen";
  } else if (newStatus === "Out for Delivery") {
    text = `${riderName} has picked up your food and is on the way!`;
    sender = "rider";
    senderName = riderName;
  } else if (newStatus === "Delivered") {
    text = isPickupOrderInUpdate
      ? "Order handed over to customer at branch counter. Enjoy your meal!"
      : "Your order has been delivered. Enjoy your meal!";
    sender = isPickupOrderInUpdate ? "admin" : "rider";
    senderName = isPickupOrderInUpdate ? "Barcode Counter" : riderName;
  }

  order.chatHistory.push({
    sender,
    senderName,
    text,
    timestamp: new Date(),
  } as IChatMessage);
  await order.save();

  if (newStatus === "Delivered" || newStatus === "Rejected") {
    await syncRiderAvailability(order.riderId);
  }
  return order;
};

const addChatMessageService = async (
  id: string,
  message: { sender: string; senderName: string; text: string },
) => {
  if (!isValidObjectId(id)) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }
  const order = await Order.findById(id);
  if (!order) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }
  order.chatHistory.push({
    sender: message.sender,
    senderName: message.senderName,
    text: message.text,
    timestamp: new Date(),
  } as IChatMessage);
  await order.save();
  return order;
};

const sysMsg = (
  order: any,
  text: string,
  sender = "admin",
  senderName = "System",
) =>
  order.chatHistory.push({
    sender,
    senderName,
    text,
    timestamp: new Date(),
  } as IChatMessage);

const assignRiderToOrderService = async (orderId: string, riderId: string) => {
  if (!isValidObjectId(orderId)) {
    const e: any = new Error("Order not found");
    e.status = 404;
    throw e;
  }
  const order = await Order.findById(orderId);
  if (!order) {
    const e: any = new Error("Order not found");
    e.status = 404;
    throw e;
  }

  if (!riderId || !riderId.trim()) {
    const previousRiderId = order.riderId;
    order.riderId = null;
    order.riderName = null;
    order.riderPhone = null;
    order.riderAssignedAt = null;
    order.riderAcceptStatus = "rejected";
    sysMsg(order, "Rider unassigned by Admin. Waiting for new rider assignment.");
    await order.save();
    if (previousRiderId) await syncRiderAvailability(previousRiderId);
    return order;
  }

  if (!isValidObjectId(riderId)) {
    const e: any = new Error("Invalid Rider ID");
    e.status = 400;
    throw e;
  }

  const rider = await User.findOne({
    _id: riderId,
    role: "rider",
    isDeleted: { $ne: true },
  });
  if (!rider) {
    const e: any = new Error("Rider not found");
    e.status = 400;
    throw e;
  }

  order.riderId = String(rider._id);
  order.riderName = rider.name;
  order.riderPhone = rider.phone || "";
  order.riderEmploymentType = rider.employmentType || "permanent";
  order.riderCommissionRate = rider.employmentType === "freelance" ? (rider.commissionRate || 15) : 0;
  order.riderAcceptStatus = "pending";
  order.riderAssignedAt = new Date();
  sysMsg(
    order,
    `Rider ${rider.name} has been assigned to this delivery. Waiting for acceptance...`,
  );
  await order.save();
  return order;
};

const acceptRiderOrderService = async (orderId: string, actorId: string) => {
  if (!isValidObjectId(orderId)) {
    const e: any = new Error("Order not found");
    e.status = 404;
    throw e;
  }
  const order = await Order.findById(orderId);
  if (!order) {
    const e: any = new Error("Order not found");
    e.status = 404;
    throw e;
  }
  if (String(order.riderId || '') !== String(actorId || '')) {
    const e: any = new Error("This order is not assigned to you.");
    e.status = 403;
    throw e;
  }

  order.riderAcceptStatus = "accepted";
  order.status = "Preparing";
  if (!order.riderAssignedAt) {
    order.riderAssignedAt = new Date();
  }
  
  sysMsg(
    order,
    `${order.riderName || "Rider"} accepted the delivery and the kitchen is preparing the order.`,
    "rider",
    order.riderName || "Rider",
  );
  await order.save();
  await syncRiderAvailability(order.riderId);
  return order;
};

const rejectRiderOrderService = async (orderId: string, actorId: string) => {
  if (!isValidObjectId(orderId)) {
    const e: any = new Error("Order not found");
    e.status = 404;
    throw e;
  }
  const order = await Order.findById(orderId);
  if (!order) {
    const e: any = new Error("Order not found");
    e.status = 404;
    throw e;
  }
  if (String(order.riderId || '') !== String(actorId || '')) {
    const e: any = new Error("This order is not assigned to you.");
    e.status = 403;
    throw e;
  }

  const oldName = order.riderName || "Rider";
  const oldRiderId = order.riderId;
  if (!order.rejectedRiderIds) order.rejectedRiderIds = [];
  if (order.riderId && !order.rejectedRiderIds.includes(order.riderId)) {
    order.rejectedRiderIds.push(order.riderId);
  }

  const next = await User.findOne({
    role: "rider",
    isDeleted: false,
    riderStatus: "Available",
    _id: { $nin: order.rejectedRiderIds.filter((x) => isValidObjectId(x)) },
  });

  if (next) {
    order.riderId = String(next._id);
    order.riderName = next.name;
    order.riderPhone = next.phone || "";
    order.riderAcceptStatus = "pending";
    order.riderAssignedAt = new Date();
    sysMsg(
      order,
      `${oldName} rejected the delivery. Auto-assigned next available rider: ${next.name}. Waiting for acceptance...`,
    );
  } else {
    order.riderId = null;
    order.riderName = null;
    order.riderPhone = null;
    order.riderAcceptStatus = null;
    order.riderAssignedAt = null;
    sysMsg(
      order,
      `${oldName} rejected the delivery. No other available riders — needs manual re-assignment.`,
    );
  }
  await order.save();
  await syncRiderAvailability(oldRiderId);
  return order;
};

const settlementOrdersFor = async (riderId: string, dateKey: string) => {
  const orders = await Order.find({
    riderId,
    $or: [{ status: "Delivered" }, { deliveredAt: { $ne: null } }],
  }).lean();
  return orders.filter((o) => orderSettlementDate(o) === dateKey);
};

const backfillSnapshots = async (orders: any[]) => {
  const legacy = orders.filter((o) => !isSnapshotted(o));
  if (!legacy.length) return orders;

  await Promise.all(
    legacy.map((o) =>
      Order.updateOne(
        { _id: o._id, deliveredAt: null },
        {
          $set: {
            deliveredAt: o.createdAt || new Date(),
            riderCommission: riderCommissionFor(o),
            cashCollected: cashCollectedFor(o),
          },
        },
        { timestamps: false },
      ),
    ),
  );
  return orders;
};

const buildSummary = (orders: any[], dateKey: string) => {
  const totals = settlementTotals(orders);
  const settled = orders.filter((o) => o.isCashSettledByAdmin);
  const submitted = orders.filter((o) => o.isSubmittedToAdmin);
  const outstanding = settlementTotals(
    orders.filter((o) => !o.isCashSettledByAdmin),
  );
  return {
    date: dateKey,
    deliveries: orders.length,
    ...totals,
    outstandingCollected: outstanding.collected,
    outstandingCommission: outstanding.commission,
    outstandingNetPayable: outstanding.netPayable,
    isSubmittedByRider: orders.length > 0 && submitted.length === orders.length,
    hasUnsubmitted: orders.some((o) => !o.isSubmittedToAdmin),
    isConfirmedByAdmin: orders.length > 0 && settled.length === orders.length,
    orderIds: orders.map((o) => String(o._id)),
  };
};

const submitRiderDailyCashService = async (riderId: string, date: unknown) => {
  const dateKey = normaliseDateKey(date);
  if (!dateKey) {
    const e: any = new Error("A valid date is required.");
    e.status = 400;
    throw e;
  }

  const orders = await settlementOrdersFor(riderId, dateKey);
  if (!orders.length) {
    const e: any = new Error("No delivered orders to submit for that date.");
    e.status = 400;
    throw e;
  }

  const pending = orders.filter(
    (o) => !o.isSubmittedToAdmin && !o.isCashSettledByAdmin,
  );
  if (!pending.length) {
    const e: any = new Error("That day's cash has already been submitted.");
    e.status = 400;
    throw e;
  }

  await backfillSnapshots(orders);

  const now = new Date();
  const result = await Order.updateMany(
    {
      _id: { $in: pending.map((o) => o._id) },
      isSubmittedToAdmin: { $ne: true },
    },
    { $set: { isSubmittedToAdmin: true, cashSubmittedAt: now } },
    { timestamps: false },
  );

  if (!result.modifiedCount) {
    const e: any = new Error("That day's cash has already been submitted.");
    e.status = 400;
    throw e;
  }

  return buildSummary(await settlementOrdersFor(riderId, dateKey), dateKey);
};

const confirmRiderCashSettlementService = async (
  riderId: string,
  date: unknown,
  adminId: string,
) => {
  const dateKey = normaliseDateKey(date);
  if (!dateKey) {
    const e: any = new Error("A valid date is required.");
    e.status = 400;
    throw e;
  }
  if (!riderId) {
    const e: any = new Error("A rider is required.");
    e.status = 400;
    throw e;
  }

  const orders = await settlementOrdersFor(riderId, dateKey);
  if (!orders.length) {
    const e: any = new Error("No delivered orders to settle for that date.");
    e.status = 400;
    throw e;
  }

  const unsettled = orders.filter((o) => !o.isCashSettledByAdmin);
  if (!unsettled.length) {
    const e: any = new Error("That day is already settled.");
    e.status = 400;
    throw e;
  }

  await backfillSnapshots(orders);

  const ids = unsettled.map((o) => o._id);

  await Order.updateMany(
    { _id: { $in: ids }, paymentStatus: "Pending" },
    { $set: { paymentStatus: "Paid" } },
    { timestamps: false },
  );

  const result = await Order.updateMany(
    { _id: { $in: ids }, isCashSettledByAdmin: { $ne: true } },
    {
      $set: {
        isSubmittedToAdmin: true,
        isCashSettledByAdmin: true,
        cashSettledAt: new Date(),
        cashSettledBy: adminId,
      },
    },
    { timestamps: false },
  );

  if (!result.modifiedCount) {
    const e: any = new Error("That day was just settled by someone else.");
    e.status = 409;
    throw e;
  }

  return buildSummary(await settlementOrdersFor(riderId, dateKey), dateKey);
};

const getRiderSettlementSummaryService = async (
  riderId: string,
  date: unknown,
) => {
  const dateKey = normaliseDateKey(date);
  if (!dateKey) {
    const e: any = new Error("A valid date is required.");
    e.status = 400;
    throw e;
  }
  return buildSummary(await settlementOrdersFor(riderId, dateKey), dateKey);
};

const recheckPaymentService = async (id: string) => {
  if (!isValidObjectId(id)) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }
  const order = await Order.findById(id);
  if (!order) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }

  order.paymentStatus = "Paid";

  if (order.status === AWAITING_PAYMENT || order.status === "Cancelled") {
    order.status = "Placed";
    order.chatHistory.push({
      sender: "admin",
      senderName: "Barcode Admin",
      text: "Payment status re-checked & confirmed! Your order is now placed.",
      timestamp: new Date(),
    } as IChatMessage);
  }

  await order.save();
  return order;
};

const getOrderMessagesService = async (id: string, actor: { _id: string; role: string }) => {
  if (!isValidObjectId(id)) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }
  const order = await Order.findById(id).select("chatHistory user riderId status").lean();
  if (!order) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }
  const isAdmin = isAdminRole(actor.role);
  const isOwner = order.user?.id === actor._id;
  const isRider = String(order.riderId || "") === String(actor._id);
  if (!isAdmin && !isOwner && !isRider) {
    const err: any = new Error("Not allowed to view messages for this order.");
    err.status = 403;
    throw err;
  }
  return order.chatHistory || [];
};

export const assertCanReopenOrder = (order: any, targetStatus: string) => {
  const currentStatus = String(order?.status || "").trim().toUpperCase();
  if (currentStatus !== "REJECTED") {
    const err: any = new Error("Only Rejected orders can be reopened.");
    err.status = 400;
    throw err;
  }

  const ps = String(order?.paymentStatus || "").trim().toLowerCase();
  if (ps === "refunded") {
    const err: any = new Error(
      "This order has already been marked as Refunded and cannot be reopened."
    );
    err.status = 400;
    throw err;
  }

  const pm = String(order?.paymentMethod || "cod").trim().toLowerCase();
  if (pm !== "cod" && ps !== "paid") {
    const err: any = new Error(
      `Cannot reopen unpaid online order. Payment status is "${order?.paymentStatus || "Pending"}".`
    );
    err.status = 400;
    throw err;
  }

  if (targetStatus !== "Accepted" && targetStatus !== "Delivered") {
    const err: any = new Error(
      'Invalid target status for reopen. Must be "Accepted" or "Delivered".'
    );
    err.status = 400;
    throw err;
  }
};

export const assertCanMarkOrderRefunded = (order: any) => {
  const pm = String(order?.paymentMethod || "cod").trim().toLowerCase();
  if (pm === "cod") {
    const err: any = new Error("Cash on Delivery (COD) orders do not require online refund.");
    err.status = 400;
    throw err;
  }

  const currentStatus = String(order?.status || "").trim().toUpperCase();
  if (currentStatus !== "REJECTED") {
    const err: any = new Error("Only Rejected orders can be marked as Refunded.");
    err.status = 400;
    throw err;
  }

  const ps = String(order?.paymentStatus || "").trim().toLowerCase();
  if (ps === "refunded") {
    const err: any = new Error("This order has already been marked as Refunded.");
    err.status = 400;
    throw err;
  }

  if (ps !== "paid") {
    const err: any = new Error(
      `Cannot mark an unpaid order as Refunded (current payment status: "${order?.paymentStatus || "Pending"}").`
    );
    err.status = 400;
    throw err;
  }
};

const reapplyOrderStockOnReopen = async (items: any[]) => {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item?.id) continue;
    const qty = Math.max(1, Number(item.quantity) || 1);
    try {
      const foodDoc = await Food.findOne({ id: Number(item.id) }).select("stock").lean();
      if (foodDoc && (foodDoc as any).stock !== null && (foodDoc as any).stock !== undefined) {
        const currentStock = Math.max(0, Number((foodDoc as any).stock) || 0);
        const nextStock = Math.max(0, currentStock - qty);
        await Food.updateOne(
          { id: Number(item.id), stock: { $ne: null } },
          { $set: { stock: nextStock, ...(nextStock === 0 ? { isAvailable: false } : {}) } }
        );
      }
    } catch {
      // Do not fail Super Admin override if a legacy food item was deleted
    }
  }
};

// 👑 Super Admin Override: Reopen a Rejected order (e.g. food was later delivered manually)
const reopenRejectedOrderService = async (
  id: string,
  payload: { targetStatus: "Accepted" | "Delivered"; reason: string },
  actor: { _id: string; email?: string; name?: string }
) => {
  if (!isValidObjectId(id)) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }

  const order = await Order.findById(id);
  if (!order) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }

  const targetStatus = payload.targetStatus || "Delivered";
  const reason = String(payload.reason || "").trim();
  if (reason.length < 5) {
    const err: any = new Error("Please provide a clear reason (minimum 5 characters).");
    err.status = 400;
    throw err;
  }

  assertCanReopenOrder(order, targetStatus);

  const previousStatus = String(order.status || "Rejected");

  // Re-deduct stock & re-claim coupon/points where possible without blocking override
  await reapplyOrderStockOnReopen(order.items);
  const redeemedPts = Number(order.pointsRedeemed) || 0;
  if (redeemedPts > 0 && order.user?.id) {
    await User.findOneAndUpdate(
      { _id: order.user.id, points: { $gte: redeemedPts } },
      { $inc: { points: -redeemedPts } }
    ).catch(() => {});
  }
  if (order.couponCode) {
    await CouponService.markCouponAsUsedService(order.couponCode, order.user?.phone).catch(() => {});
  }

  const isPickupOrderInReopen = order.orderType
    ? order.orderType === "pickup"
    : Boolean(order.pickupBranchId || order.pickupBranchName || order.deliveryArea === "Self Pickup");

  order.status = targetStatus;

  if (targetStatus === "Delivered") {
    if (!order.riderEmploymentType && order.riderId && isValidObjectId(order.riderId)) {
      const assignedRider = await User.findById(order.riderId).lean();
      if (assignedRider) {
        order.riderEmploymentType = assignedRider.employmentType || "permanent";
        order.riderCommissionRate =
          assignedRider.employmentType === "freelance" ? assignedRider.commissionRate || 15 : 0;
      }
    }
    if (!order.deliveredAt) {
      order.deliveredAt = new Date();
    }
    order.cashCollected = isPickupOrderInReopen ? 0 : cashCollectedFor(order);
    order.riderCommission =
      !isPickupOrderInReopen &&
      order.riderId &&
      String(order.riderAcceptStatus || "").toLowerCase() === "accepted"
        ? riderCommissionFor(order)
        : 0;

    if (!order.pointsEarned && order.user?.id) {
      const earned = pointsForSubtotal(order.subtotal);
      if (earned > 0) {
        order.pointsEarned = earned;
        await User.findByIdAndUpdate(order.user.id, { $inc: { points: earned } }).catch(() => {});
      }
    }
  }

  if (!Array.isArray(order.overrideHistory)) {
    order.overrideHistory = [];
  }
  order.overrideHistory.push({
    action: "reopen",
    fromStatus: previousStatus,
    toStatus: targetStatus,
    reason,
    reference: "",
    adminId: String(actor?._id || ""),
    adminEmail: String(actor?.email || ""),
    adminName: String(actor?.name || actor?.email || "Super Admin"),
    timestamp: new Date(),
  });

  order.chatHistory.push({
    sender: "admin",
    senderName: "Super Admin",
    text:
      targetStatus === "Delivered"
        ? `Order reopened and marked Delivered by Super Admin. Note: ${reason}`
        : `Order reopened and restored to Accepted queue by Super Admin. Note: ${reason}`,
    timestamp: new Date(),
  } as IChatMessage);

  await order.save();

  if (order.riderId) {
    await syncRiderAvailability(order.riderId);
  }

  return order;
};

// 👑 Super Admin Action: Mark a Rejected Paid Online order as Refunded with reference ID
const markOrderRefundedService = async (
  id: string,
  payload: { refundReference: string; refundNote?: string },
  actor: { _id: string; email?: string; name?: string }
) => {
  if (!isValidObjectId(id)) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }

  const order = await Order.findById(id);
  if (!order) {
    const err: any = new Error("Order not found");
    err.status = 404;
    throw err;
  }

  const refundReference = String(payload.refundReference || "").trim();
  const refundNote = String(payload.refundNote || "").trim();
  if (refundReference.length < 2) {
    const err: any = new Error("Refund reference or Transaction ID is required.");
    err.status = 400;
    throw err;
  }

  assertCanMarkOrderRefunded(order);

  const previousPaymentStatus = String(order.paymentStatus || "Paid");
  order.paymentStatus = "Refunded";
  order.refundReference = refundReference;
  order.refundNote = refundNote;
  order.refundedAt = new Date();
  order.refundedBy = String(actor?._id || "");

  if (!Array.isArray(order.overrideHistory)) {
    order.overrideHistory = [];
  }
  order.overrideHistory.push({
    action: "refund",
    fromStatus: previousPaymentStatus,
    toStatus: "Refunded",
    reason: refundNote || "Manual refund completed",
    reference: refundReference,
    adminId: String(actor?._id || ""),
    adminEmail: String(actor?.email || ""),
    adminName: String(actor?.name || actor?.email || "Super Admin"),
    timestamp: new Date(),
  });

  order.chatHistory.push({
    sender: "admin",
    senderName: "Barcode Accounts",
    text: `Your refund has been processed (Ref: ${refundReference}).${refundNote ? ` Note: ${refundNote}` : ""} Please allow 3–7 business days depending on your bank/MFS provider.`,
    timestamp: new Date(),
  } as IChatMessage);

  await order.save();
  return order;
};

export const OrderService = {
  getPendingCountService,
  submitRiderDailyCashService,
  confirmRiderCashSettlementService,
  getRiderSettlementSummaryService,
  recheckPaymentService,
  createOrderService,
  getAllOrdersService,
  getOrdersForUserService,
  getOrdersForRiderService,
  getOrderByIdService,
  getOrderMessagesService,
  updateOrderStatusService,
  reopenRejectedOrderService,
  markOrderRefundedService,
  addChatMessageService,
  assignRiderToOrderService,
  acceptRiderOrderService,
  rejectRiderOrderService,
};
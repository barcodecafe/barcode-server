/* eslint-disable @typescript-eslint/no-explicit-any */
import { isValidObjectId } from 'mongoose';
import config from '../../config';
import { Order } from '../order/order.model';
import { User } from '../user/user.model';
import { CouponService } from '../coupon/coupon.service';
import { AWAITING_PAYMENT } from '../order/order.interface';
import { restockOrderItems } from '../order/order.service';
import { isAdminRole } from '../../middlewares/auth';
import { SslcommerzService, isDemoMode } from './sslcommerz.service';
import { trackServerPurchase } from '../marketing/marketing.capi';

// 🔒 demo mode (free payments) production-এ চলতে দেওয়া যাবে না (QA §2.2)
const isProdDemo = () => config.node_env === 'production' && isDemoMode();

// tran_id → order. আমরা order-এর নিজের ObjectId কেই tran_id হিসেবে পাঠাই, তাই
// প্রথমে সেটাই দেখি; পুরনো/ভিন্ন tran_id হলে transactionId দিয়ে খুঁজি।
const findOrderByTranId = async (tranId: string) =>
  isValidObjectId(tranId)
    ? await Order.findById(tranId)
    : await Order.findOne({ transactionId: tranId });

// একমাত্র জায়গা যেখানে order 'Paid' হয় — gateway যাচাই হয়ে যাওয়ার পর ডাকা হয়।
// ⚠️ atomic: IPN আর success-redirect প্রায়ই একসাথে আসে। আগে read-then-save করায়
// দুটোই পাস করে **দুটো "Payment received" মেসেজ** বসাত, আর পুরো ডকুমেন্ট save করায়
// এর মাঝে হওয়া rider-assign/chat লেখা মুছে যেতে পারত। এখন একটাই শর্তসাপেক্ষ আপডেট।
const markOrderPaid = async (
  order: any,
  tranId: string,
  meta?: {
    cardType?: string;
    cardBrand?: string;
    cardIssuer?: string;
    bankTranId?: string;
    valId?: string;
  },
) => {
  // অনলাইন অর্ডার এতক্ষণ 'Awaiting Payment' (বা অসম্পূর্ণ পেমেন্টে 'Cancelled')-এ ধরে রাখা ছিল — আসল অর্ডার নয়।
  // টাকা নিশ্চিত হলো, তাই এখনই সেটা সত্যিকারের অর্ডার হয়ে অ্যাডমিনের কিউতে ঢোকে।
  const isHeld = order.status === AWAITING_PAYMENT || order.status === 'Cancelled';

  const setFields: Record<string, any> = {
    paymentStatus: 'Paid',
    transactionId: tranId,
    ...(isHeld ? { status: 'Placed' } : {}),
  };
  if (meta?.cardType) setFields.cardType = meta.cardType;
  if (meta?.cardBrand) setFields.cardBrand = meta.cardBrand;
  if (meta?.cardIssuer) setFields.cardIssuer = meta.cardIssuer;
  if (meta?.bankTranId) setFields.bankTranId = meta.bankTranId;
  if (meta?.valId) setFields.valId = meta.valId;

  const channelText = meta?.cardType ? ` via ${meta.cardType}` : '';

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, paymentStatus: { $ne: 'Paid' } },
    {
      $set: setFields,
      $push: {
        chatHistory: {
          $each: [
            {
              sender: 'admin', senderName: 'System',
              text: `Payment received successfully${channelText}. Thank you!`, timestamp: new Date(),
            },
            ...(isHeld
              ? [{
                  sender: 'admin', senderName: 'Barcode Admin',
                  text: 'Your order is confirmed! We are reviewing it and will begin preparation shortly.',
                  timestamp: new Date(),
                }]
              : []),
          ],
        },
      },
    },
    { new: true, runValidators: true },
  ); // null = আরেকটা callback একই সময়ে settle করে ফেলেছে

  if (!updated && meta && (meta.cardType || meta.bankTranId || meta.valId)) {
    // If order was already marked Paid earlier by a concurrent IPN without full metadata, fill in metadata
    await Order.findByIdAndUpdate(order._id, {
      $set: {
        ...(meta.cardType ? { cardType: meta.cardType } : {}),
        ...(meta.cardBrand ? { cardBrand: meta.cardBrand } : {}),
        ...(meta.cardIssuer ? { cardIssuer: meta.cardIssuer } : {}),
        ...(meta.bankTranId ? { bankTranId: meta.bankTranId } : {}),
        ...(meta.valId ? { valId: meta.valId } : {}),
      },
    });
  }

  if (updated && isHeld) {
    try {
      const { io } = await import('../../../server');
      io.to('admins').emit('order_created', updated);
      io.to('admins').emit('admin_new_order', updated);
      const pendingCount = await Order.countDocuments({
        status: { $in: ['Placed', 'Pending', 'PLACED', 'PENDING'] },
      });
      io.to('admins').emit('pending_count_updated', {
        count: pendingCount,
        pendingCount,
        data: pendingCount,
      });
    } catch (sErr) {
      console.error('Socket emit on paid order failed:', sErr);
    }
  }

  if (updated) {
    trackServerPurchase(updated).catch(() => {});
  }

  return updated;
};

// gateway-এর validation payload আমাদের order-এর সাথে মেলে কিনা (tampering রোধ)।
const validationMatchesOrder = (validation: any, order: any, tranId: string) => {
  const okStatus = validation?.status === 'VALID' || validation?.status === 'VALIDATED';
  const amountOk = Math.abs(Number(validation?.amount) - order.total) < 0.01;
  const currencyOk = !validation?.currency || validation.currency === 'BDT';
  const tranOk = validation?.tran_id === tranId;
  return okStatus && amountOk && currencyOk && tranOk;
};

// POST /payments/init — amount সার্ভারের order.total থেকে (client কখনো amount দেয় না)
const initPaymentService = async (
  orderId: string,
  actor: { _id: string; role: string },
  callbackBase?: string,
) => {
  if (isProdDemo()) {
    const e: any = new Error('Payment gateway is not configured.'); e.status = 503; throw e;
  }
  if (!isValidObjectId(orderId)) {
    const e: any = new Error('Order not found'); e.status = 404; throw e;
  }
  const order = await Order.findById(orderId);
  if (!order) { const e: any = new Error('Order not found'); e.status = 404; throw e; }

  // ownership — owner বা admin/super_admin
  if (!isAdminRole(actor.role) && order.user.id !== actor._id) {
    const e: any = new Error('You are not allowed to pay for this order'); e.status = 403; throw e;
  }
  if (order.paymentStatus === 'Paid') {
    const e: any = new Error('This order is already paid.'); e.status = 400; throw e;
  }
  if (order.paymentStatus === 'Refunded') {
    const e: any = new Error('This order has already been refunded.'); e.status = 400; throw e;
  }
  if (order.status === 'Rejected') {
    const e: any = new Error('This order was rejected and cannot be paid.'); e.status = 400; throw e;
  }
  if (order.paymentStatus === 'Failed' || order.paymentStatus === 'Cancelled' || order.status === 'Cancelled') {
    const e: any = new Error(
      'This payment session was cancelled or expired and any stock, coupons, or points were restored. Please place a new order.'
    );
    e.status = 400;
    throw e;
  }

  const tranId = String(order._id); // unique
  const session: any = await SslcommerzService.initSession({
    amount: order.total, // 🔒 সার্ভারের হিসাব করা total
    tranId,
    customerName: order.user.name,
    customerEmail: order.user.email,
    customerPhone: order.user.phone,
    callbackBase, // এই API-র আসল public origin (নিচে publicApiBase দেখুন)
  });

  if (session.status !== 'SUCCESS' && session.status !== 'VALID' && !session.GatewayPageURL) {
    const e: any = new Error(session.failedreason || 'Failed to initiate payment'); e.status = 502; throw e;
  }

  order.transactionId = tranId;
  await order.save();

  return { gatewayUrl: session.GatewayPageURL, tranId, isDemo: !!session.isDemo };
};

// POST /payments/ipn — gateway callback (real mode: SSLCommerz validate; demo: accept)
// 🔒 paymentStatus এখানেই সার্ভারে সেট হয় — client কখনো "Paid" পাঠাতে পারে না (N1)
const handleIpnService = async (body: any) => {
  if (isProdDemo()) return { updated: false, reason: 'gateway not configured' };

  const tranId = body.tran_id || body.tranId;
  const valId = body.val_id || body.valId; // genuine IPN always sends val_id (fallback সরানো)
  if (!tranId) return { updated: false, reason: 'no tran_id' };

  const order = await findOrderByTranId(tranId);
  if (!order) return { updated: false, reason: 'order not found' };

  let validation: any = null;
  // real mode: gateway validate + amount/currency/tran_id যাচাই (tampering রোধ — QA §2.1)
  if (!isDemoMode()) {
    if (!valId) return { updated: false, reason: 'no val_id' }; // genuine IPN-এ val_id সবসময় থাকে; tranId fallback নয়
    validation = await SslcommerzService.validateTransaction(valId);
    if (!validationMatchesOrder(validation, order, tranId)) {
      return { updated: false, reason: 'gateway validation failed (status/amount/currency/tran_id)' };
    }
  }

  const meta = {
    cardType: validation?.card_type || body?.card_type || (isDemoMode() ? 'DEMO' : ''),
    cardBrand: validation?.card_brand || body?.card_brand || (isDemoMode() ? 'DEMO' : ''),
    cardIssuer: validation?.card_issuer || body?.card_issuer || (isDemoMode() ? 'Demo Gateway' : ''),
    bankTranId: validation?.bank_tran_id || body?.bank_tran_id || '',
    valId: validation?.val_id || valId || body?.val_id || '',
  };

  if (order.paymentStatus === 'Paid') {
    if (meta.cardType && !order.cardType) {
      await Order.findByIdAndUpdate(order._id, { $set: meta });
    }
    return { updated: true, orderId: String(order._id), alreadyPaid: true };
  }

  await markOrderPaid(order, tranId, meta);
  return { updated: true, orderId: String(order._id) };
};

// gateway যেসব status দিলে বোঝা যায় পেমেন্ট সত্যিই হয়নি।
const GATEWAY_FAILURE_STATUSES = new Set([
  'FAILED', 'CANCELLED', 'CANCELED', 'EXPIRED', 'UNATTEMPTED', 'DECLINED',
]);

// gateway fail/cancel return — আগে এখানে কিছুই লেখা হতো না, তাই ফেল করা অনলাইন
// অর্ডার আর সাধারণ COD অর্ডার দেখতে হুবহু এক থাকত ('Placed' + 'Pending')।
//
// 🔒 এই রুট দুটো **পাবলিক** (gateway-কে টোকেন ছাড়াই ঢুকতে হয়), তাই request body
// কখনোই প্রমাণ নয় — নিছক ইনপুট। এই গার্ডগুলো ছাড়া যে কেউ
// `POST /api/payments/fail` এ `tran_id=<যেকোনো order id>` পাঠিয়ে অন্যের order
// উল্টে দিতে পারত (QA-তে ধরা পড়েছে)। তাই:
//   ১. শুধু Pending → Failed/Cancelled; কোনো terminal status আর বদলাবে না
//      (এতে fail/cancel পালাক্রমে পাঠিয়ে বারবার note ঠেলার পথও বন্ধ)
//   ২. শুধু সেই order যার সত্যিই একটা অনলাইন পেমেন্ট সেশন খোলা আছে
//   ৩. আসল কর্তৃপক্ষ gateway নিজেই — তাকে জিজ্ঞেস করেই তবে লেখা হয়
// সন্দেহ হলে কিছুই লেখা হয় না, অর্থাৎ পুরনো (নিরাপদ) আচরণেই ফিরে যায়।
const handleGatewayFailureService = async (body: any, outcome: 'Failed' | 'Cancelled') => {
  if (isProdDemo()) return { updated: false, reason: 'gateway not configured' };

  const tranId = body?.tran_id || body?.tranId;
  if (!tranId) return { updated: false, reason: 'no tran_id' };

  const order = await findOrderByTranId(String(tranId));
  if (!order) return { updated: false, reason: 'order not found' };
  if (order.paymentStatus !== 'Pending') {
    return { updated: false, reason: `payment already ${order.paymentStatus}` };
  }
  if (order.paymentMethod === 'cod' || !order.transactionId) {
    return { updated: false, reason: 'no online payment session for this order' };
  }
  // The claimed tran_id must be the one we actually opened the session with —
  // checked before we spend an outbound gateway call on an unauthenticated request.
  if (order.transactionId !== String(tranId)) {
    return { updated: false, reason: 'tran_id does not match this order\'s session' };
  }

  if (!isDemoMode()) {
    const result: any = await SslcommerzService.queryByTransactionId(String(tranId));
    const elements: any[] = Array.isArray(result?.element) ? result.element : [];

    // একটা সফল পেমেন্ট fail URL-এ এসে পড়লেও সেটা সফলই — settle করে দাও।
    const settled = elements.find((el) => validationMatchesOrder(el, order, String(tranId)));
    if (settled) {
      const meta = {
        cardType: settled?.card_type,
        cardBrand: settled?.card_brand,
        cardIssuer: settled?.card_issuer,
        bankTranId: settled?.bank_tran_id,
        valId: settled?.val_id,
      };
      const paid = await markOrderPaid(order, String(tranId), meta);
      return { updated: !!paid, orderId: String(order._id), settledInstead: true };
    }

    const confirmed = elements.some((el) =>
      GATEWAY_FAILURE_STATUSES.has(String(el?.status || '').toUpperCase()));
    if (!confirmed) {
      // gateway এই tran_id চেনেই না (INVALID) বা এখনো ঝুলে আছে — জাল callback
      // এখানেই আটকায়, কারণ চেষ্টা না করা পেমেন্টের কোনো failure রেকর্ড থাকে না।
      return { updated: false, reason: 'gateway did not confirm a failed payment' };
    }
  }

  // atomic — শর্ত মিললে তবেই লেখে, তাই একসাথে আসা দুটো callback ডুপ্লিকেট note বসাতে পারে না
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, paymentStatus: 'Pending' },
    {
      $set: { 
        paymentStatus: outcome,
        status: 'Cancelled',
      },
      $push: {
        chatHistory: {
          sender: 'admin', senderName: 'System',
          text:
            outcome === 'Cancelled'
              ? 'Online payment was cancelled. Your order has been cancelled — you can retry payment from the tracking page.'
              : 'Online payment failed. Your order has been cancelled — you can retry payment from the tracking page.',
          timestamp: new Date(),
        },
      },
    },
    { new: true, runValidators: true },
  );
  if (!updated) return { updated: false, reason: 'already recorded by a concurrent callback' };

  // Loyalty points are taken when the order is created, so an order that never
  // gets paid must give them back — otherwise a failed payment quietly costs the
  // customer their points. Safe to do here: the update above is atomic, so only
  // one caller ever reaches this line for a given order.
  if ((updated.pointsRedeemed || 0) > 0) {
    await User.findByIdAndUpdate(updated.user.id, { $inc: { points: updated.pointsRedeemed } });
  }

  if (updated.couponCode) {
    try {
      await CouponService.rollbackCouponUsageService(updated.couponCode, updated.user?.phone);
    } catch (cErr) {
      console.error('Failed to rollback coupon usage:', cErr);
    }
  }

  // 🔄 Restock inventory on failed/cancelled online payment
  await restockOrderItems(updated.items);

  try {
    const { io } = await import('../../../server');
    if (order.status !== AWAITING_PAYMENT) {
      io.to('admins').emit('order_updated', updated);
    }
    if (updated.user?.id) {
      io.to(`user:${updated.user.id}`).emit('order_updated', updated);
    }
    const { OrderService } = await import('../order/order.service');
    const pendingCount = await OrderService.getPendingCountService();
    io.to('admins').emit('pending_count_updated', {
      count: pendingCount,
      pendingCount,
      data: pendingCount,
    });
  } catch (sErr) {
    console.error('Socket emit on failed order update failed:', sErr);
  }

  return { updated: true, orderId: String(order._id) };
};

// POST /payments/recheck/:orderId (admin) — callback হারিয়ে গেলে উদ্ধারের পথ।
// val_id লাগে না; আমাদের tran_id দিয়ে gateway-কে জিজ্ঞেস করি আসলে কী হয়েছিল।
// এটাই সেই ২টা আটকে থাকা লাইভ order ঠিক করার উপায়।
const recheckPaymentService = async (orderId: string) => {
  if (isProdDemo()) {
    const e: any = new Error('Payment gateway is not configured.'); e.status = 503; throw e;
  }
  if (!isValidObjectId(orderId)) { const e: any = new Error('Order not found'); e.status = 404; throw e; }
  const order = await Order.findById(orderId);
  if (!order) { const e: any = new Error('Order not found'); e.status = 404; throw e; }

  const tranId = order.transactionId || String(order._id);

  if (order.paymentStatus === 'Paid') {
    // If order is paid but missing cardType metadata, query gateway to backfill it
    if (!order.cardType && !isDemoMode()) {
      try {
        const result: any = await SslcommerzService.queryByTransactionId(tranId);
        const elements: any[] = Array.isArray(result?.element) ? result.element : [];
        const settled = elements.find((el) => validationMatchesOrder(el, order, tranId));
        if (settled?.card_type) {
          await Order.findByIdAndUpdate(order._id, {
            $set: {
              cardType: settled.card_type,
              cardBrand: settled.card_brand || '',
              cardIssuer: settled.card_issuer || '',
              bankTranId: settled.bank_tran_id || '',
              valId: settled.val_id || '',
            },
          });
          return { changed: true, paymentStatus: 'Paid', cardType: settled.card_type, reason: `Payment channel updated to ${settled.card_type}` };
        }
      } catch (err: any) {
        console.warn(`[payments] Failed to backfill cardType on recheck for order ${orderId}:`, err?.message || err);
      }
    }
    return { changed: false, paymentStatus: 'Paid', cardType: order.cardType, reason: 'Order was already marked paid.' };
  }

  const result: any = await SslcommerzService.queryByTransactionId(tranId);
  const elements: any[] = Array.isArray(result?.element) ? result.element : [];

  const settled = elements.find((el) => validationMatchesOrder(el, order, tranId));
  if (settled) {
    const meta = {
      cardType: settled?.card_type,
      cardBrand: settled?.card_brand,
      cardIssuer: settled?.card_issuer,
      bankTranId: settled?.bank_tran_id,
      valId: settled?.val_id,
    };
    // markOrderPaid returns null when a concurrent call settled it first — don't
    // claim we changed something we didn't.
    const paid = await markOrderPaid(order, tranId, meta);
    return {
      changed: !!paid,
      paymentStatus: 'Paid',
      cardType: settled?.card_type,
      reason: paid
        ? `Gateway confirmed this payment via ${settled?.card_type || 'Online'}. Order marked paid.`
        : 'Gateway confirmed this payment; it was already settled.',
    };
  }

  // অচেনা tran_id-তে SSLCommerz খালি অ্যারে দেয় না — status 'INVALID' এর একটা
  // element দেয় (লাইভ গেটওয়েতে যাচাই করা)। দুটোরই মানে এক: এই order-এর কোনো
  // সম্পন্ন পেমেন্ট গেটওয়ের কাছে নেই।
  // গেটওয়ে 'INVALID' এবং 'INVALID_TRANSACTION' দুটোই ব্যবহার করে — prefix দিয়ে দুটোই ধরি
  const real = elements.filter((el) => !String(el?.status || '').toUpperCase().startsWith('INVALID'));
  if (!real.length) {
    return {
      changed: false,
      paymentStatus: order.paymentStatus,
      reason: 'The gateway has no completed payment for this order — the customer never finished paying.',
    };
  }

  // লেনদেন আছে কিন্তু আমাদের order-এর সাথে মেলেনি (status/amount/currency) —
  // এখানে নিজে থেকে 'Paid' করা যাবে না, কারণ টাকাটা সত্যিই আসেনি।
  const statuses = [...new Set(real.map((el) => String(el?.status || 'UNKNOWN')))].join(', ');
  return {
    changed: false,
    paymentStatus: order.paymentStatus,
    reason: `The gateway reports this payment as ${statuses}, so the order was not settled.`,
  };
};

// GET /payments/status/:orderId — owner/admin
const getPaymentStatusService = async (orderId: string, actor: { _id: string; role: string }) => {
  if (!isValidObjectId(orderId)) return null;
  const order = await Order.findById(orderId);
  if (!order) return null;
  if (!isAdminRole(actor.role) && order.user.id !== actor._id) {
    const e: any = new Error('Not allowed'); e.status = 403; throw e;
  }
  return {
    orderId: String(order._id),
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    transactionId: order.transactionId,
    cardType: order.cardType,
    cardBrand: order.cardBrand,
    cardIssuer: order.cardIssuer,
    bankTranId: order.bankTranId,
    valId: order.valId,
  };
};

export const PaymentService = {
  initPaymentService,
  handleIpnService,
  handleGatewayFailureService,
  recheckPaymentService,
  getPaymentStatusService,
};

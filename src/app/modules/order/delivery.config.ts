// ─────────────────────────────────────────────────────────────────────────────
// Delivery charge — region-ভিত্তিক flat rate (single source of truth, server-side)।
// ⚠️ frontend-এর deliveryService.js এর সাথে মিল রাখতে হবে (দাম সার্ভারই চূড়ান্ত করে)।
// পরে #13-এ branch coordinate থেকে দূরত্ব হিসাব করে এটা distance-based করা হবে।
// ─────────────────────────────────────────────────────────────────────────────

export const DELIVERY_CHARGE_BY_AREA: Record<string, number> = {
  Dhaka: 60,
  Chattogram: 80,
  "Cox's Bazar": 120,
};

export const DEFAULT_DELIVERY_CHARGE = 100;

export const getDeliveryCharge = (area?: string): number => {
  if (!area) return DEFAULT_DELIVERY_CHARGE;
  const key = String(area).trim();
  return DELIVERY_CHARGE_BY_AREA[key] ?? DEFAULT_DELIVERY_CHARGE;
};

// per-branch zone → charge (primary)। branch-এ zone মিললে ওটা, নাহলে branch default,
// একদম না থাকলে global fallback। branch = Branch doc (deliveryZones, defaultDeliveryCharge)।
export const chargeFromBranch = (branch: any, area?: string): number => {
  const key = (area || '').toString().trim();
  const zones = branch?.deliveryZones;
  if (key && Array.isArray(zones)) {
    const z = zones.find((x: any) => String(x.name).trim() === key);
    if (z && z.charge !== undefined && z.charge !== null) {
      return Number(z.charge);
    }
  }
  if (branch && branch.defaultDeliveryCharge !== undefined && branch.defaultDeliveryCharge !== null) {
    return Number(branch.defaultDeliveryCharge);
  }
  return getDeliveryCharge(area);
};

// per-region zone → charge (primary path now that ordering is region-based).
// region-এ area মিললে ওটা, নাহলে region default, একদম না থাকলে global fallback।
// region = Region doc (deliveryZones, defaultDeliveryCharge)।
export const chargeFromRegion = (region: any, area?: string): number => {
  const key = (area || '').toString().trim().toLowerCase();
  const zones = region?.deliveryZones;
  if (key && Array.isArray(zones)) {
    const z = zones.find((x: any) => String(x?.name || '').trim().toLowerCase() === key);
    if (z && z.charge !== undefined && z.charge !== null) {
      return Number(z.charge);
    }
  }
  // 🎯 FIX: defaultDeliveryCharge 0 (Free delivery) হলেও যেন Fallback এ না যায়
  if (region && region.defaultDeliveryCharge !== undefined && region.defaultDeliveryCharge !== null) {
    return Number(region.defaultDeliveryCharge);
  }
  return getDeliveryCharge(area);
};

/**
 * Validates that a region supports home delivery (has at least one deliveryZone)
 * and that the requested deliveryArea exists in that region's deliveryZones.
 */
export const assertDeliverableRegion = (region: any, deliveryArea?: string): void => {
  if (!region) {
    const err: any = new Error('Selected region is not available.');
    err.status = 400;
    throw err;
  }

  const zones = Array.isArray(region.deliveryZones) ? region.deliveryZones : [];
  if (zones.length === 0) {
    const err: any = new Error(
      `Home delivery is not currently available in ${region.name || 'this region'}.`,
    );
    err.status = 400;
    throw err;
  }

  const cleanArea = String(deliveryArea || '').trim().toLowerCase();
  if (!cleanArea) {
    const err: any = new Error('Please select a delivery area.');
    err.status = 400;
    throw err;
  }

  const matched = zones.some(
    (z: any) => String(z?.name || '').trim().toLowerCase() === cleanArea,
  );
  if (!matched) {
    const err: any = new Error(
      `Home delivery is not available in "${String(deliveryArea).trim()}" for ${region.name || 'this region'}.`,
    );
    err.status = 400;
    throw err;
  }
};
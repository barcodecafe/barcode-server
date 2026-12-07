/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from 'crypto';
import config from '../../config';
import { Settings } from '../settings/settings.model';

const sha256 = (value?: string | null): string | undefined => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return undefined;
  return crypto.createHash('sha256').update(normalized).digest('hex');
};

const normalizePhoneForHash = (phone?: string | null): string | undefined => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return undefined;
  const e164 = digits.startsWith('01') ? `88${digits}` : digits;
  return sha256(e164);
};

const resolveTrackingIds = async () => {
  let metaPixelId = config.marketing.meta_pixel_id;
  let ga4MeasurementId = config.marketing.ga4_measurement_id;

  if (!metaPixelId || !ga4MeasurementId) {
    try {
      const settings = await Settings.findOne({})
        .select('metaPixelId ga4MeasurementId')
        .lean();
      if (!metaPixelId && settings?.metaPixelId) metaPixelId = settings.metaPixelId;
      if (!ga4MeasurementId && settings?.ga4MeasurementId) {
        ga4MeasurementId = settings.ga4MeasurementId;
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return {
    metaPixelId: String(metaPixelId || '').trim(),
    metaAccessToken: String(config.marketing.meta_capi_access_token || '').trim(),
    metaTestCode: String(config.marketing.meta_test_event_code || '').trim(),
    ga4MeasurementId: String(ga4MeasurementId || '').trim(),
    ga4ApiSecret: String(config.marketing.ga4_api_secret || '').trim(),
    webhookUrl: String(config.marketing.webhook_url || '').trim(),
  };
};

/**
 * Outbound webhook for external marketing automation (SMS, WhatsApp, CRM, n8n/Zapier).
 */
export const dispatchMarketingWebhook = async (event: string, data: Record<string, any>) => {
  const webhookUrl = String(config.marketing.webhook_url || '').trim();
  if (!webhookUrl) return { skipped: true };

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event,
        timestamp: new Date().toISOString(),
        data,
      }),
      signal: AbortSignal.timeout(5000),
    });
    return { ok: res.ok, status: res.status };
  } catch (err: any) {
    console.warn(`⚠️ Marketing webhook (${event}) failed:`, err?.message || err);
    return { ok: false };
  }
};

/**
 * Fires server-side Meta Conversions API (CAPI) + GA4 Measurement Protocol on confirmed order.
 * Never throws so order confirmation / payment IPN is never blocked.
 */
export const trackServerPurchase = async (
  order: any,
  requestMeta?: { ip?: string; userAgent?: string; sourceUrl?: string },
) => {
  if (!order) return;
  try {
    const ids = await resolveTrackingIds();
    const eventId = String(order.marketingEventId || `ord_${order._id}`);
    const orderId = String(order._id || order.id || '');
    const items = Array.isArray(order.items) ? order.items : [];
    const totalValue = Number(order.total) || 0;

    // 1. Meta Conversions API (Purchase)
    if (ids.metaPixelId && ids.metaAccessToken) {
      const userData: Record<string, any> = {};
      const hashedEmail = sha256(order.user?.email);
      const hashedPhone = normalizePhoneForHash(order.user?.phone);
      const hashedName = sha256(order.user?.name);
      if (hashedEmail) userData.em = [hashedEmail];
      if (hashedPhone) userData.ph = [hashedPhone];
      if (hashedName) userData.fn = [hashedName];
      if (order.user?.id) userData.external_id = [sha256(String(order.user.id))];
      if (order.attribution?.fbp) userData.fbp = order.attribution.fbp;
      if (order.attribution?.fbc) userData.fbc = order.attribution.fbc;
      if (requestMeta?.ip) userData.client_ip_address = requestMeta.ip;
      if (requestMeta?.userAgent) userData.client_user_agent = requestMeta.userAgent;

      const metaPayload: Record<string, any> = {
        data: [
          {
            event_name: 'Purchase',
            event_time: Math.floor(Date.now() / 1000),
            event_id: eventId,
            action_source: 'website',
            event_source_url:
              requestMeta?.sourceUrl ||
              order.attribution?.landingPage ||
              config.client_url.split(',')[0].trim(),
            user_data: userData,
            custom_data: {
              currency: 'BDT',
              value: totalValue,
              order_id: orderId,
              content_type: 'product',
              num_items: items.reduce((sum: number, i: any) => sum + (Number(i.quantity) || 1), 0),
              contents: items.map((i: any) => ({
                id: String(i.id),
                quantity: Number(i.quantity) || 1,
                item_price: Number(i.price) || 0,
              })),
            },
          },
        ],
      };
      if (ids.metaTestCode) {
        metaPayload.test_event_code = ids.metaTestCode;
      }

      fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(ids.metaPixelId)}/events?access_token=${encodeURIComponent(ids.metaAccessToken)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(metaPayload),
          signal: AbortSignal.timeout(5000),
        },
      ).catch((err) => {
        console.warn('⚠️ Meta CAPI Purchase dispatch failed:', err?.message || err);
      });
    }

    // 2. GA4 Measurement Protocol (purchase)
    if (ids.ga4MeasurementId && ids.ga4ApiSecret) {
      const clientId =
        String(order.user?.id || '').trim() || `srv.${orderId || Date.now()}`;
      const gaPayload = {
        client_id: clientId,
        user_id: order.user?.id ? String(order.user.id) : undefined,
        events: [
          {
            name: 'purchase',
            params: {
              transaction_id: orderId,
              currency: 'BDT',
              value: totalValue,
              shipping: Number(order.deliveryCharge) || 0,
              coupon: order.couponCode || undefined,
              items: items.map((i: any) => ({
                item_id: String(i.id),
                item_name: String(i.name || ''),
                item_category: String(i.category || ''),
                price: Number(i.price) || 0,
                quantity: Number(i.quantity) || 1,
              })),
            },
          },
        ],
      };

      fetch(
        `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(ids.ga4MeasurementId)}&api_secret=${encodeURIComponent(ids.ga4ApiSecret)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(gaPayload),
          signal: AbortSignal.timeout(5000),
        },
      ).catch((err) => {
        console.warn('⚠️ GA4 MP purchase dispatch failed:', err?.message || err);
      });
    }

    // 3. Optional Marketing Automation Webhook (SMS/WhatsApp/CRM)
    if (ids.webhookUrl) {
      dispatchMarketingWebhook('order_confirmed', {
        orderId,
        total: totalValue,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        orderType: order.orderType,
        couponCode: order.couponCode || '',
        customer: {
          id: order.user?.id,
          name: order.user?.name,
          phone: order.user?.phone,
          email: order.user?.email,
        },
        attribution: order.attribution || null,
      }).catch(() => {});
    }
  } catch (err: any) {
    console.warn('⚠️ trackServerPurchase error:', err?.message || err);
  }
};

/**
 * Fires server-side Meta CompleteRegistration + webhook on new customer signup.
 */
export const trackServerSignup = async (user: any) => {
  if (!user) return;
  try {
    const ids = await resolveTrackingIds();
    const userId = String(user._id || user.id || '');

    if (ids.metaPixelId && ids.metaAccessToken) {
      const userData: Record<string, any> = {};
      const hashedEmail = sha256(user.email);
      const hashedPhone = normalizePhoneForHash(user.phone);
      const hashedName = sha256(user.name);
      if (hashedEmail) userData.em = [hashedEmail];
      if (hashedPhone) userData.ph = [hashedPhone];
      if (hashedName) userData.fn = [hashedName];
      if (userId) userData.external_id = [sha256(userId)];
      if (user.attribution?.fbp) userData.fbp = user.attribution.fbp;
      if (user.attribution?.fbc) userData.fbc = user.attribution.fbc;

      const payload: Record<string, any> = {
        data: [
          {
            event_name: 'CompleteRegistration',
            event_time: Math.floor(Date.now() / 1000),
            event_id: `reg_${userId || Date.now()}`,
            action_source: 'website',
            event_source_url:
              user.attribution?.landingPage || config.client_url.split(',')[0].trim(),
            user_data: userData,
          },
        ],
      };
      if (ids.metaTestCode) payload.test_event_code = ids.metaTestCode;

      fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(ids.metaPixelId)}/events?access_token=${encodeURIComponent(ids.metaAccessToken)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        },
      ).catch(() => {});
    }

    if (ids.webhookUrl) {
      dispatchMarketingWebhook('user_registered', {
        userId,
        name: user.name,
        phone: user.phone,
        email: user.email,
        membershipId: user.membershipId,
        attribution: user.attribution || null,
      }).catch(() => {});
    }
  } catch {
    // Non-fatal
  }
};

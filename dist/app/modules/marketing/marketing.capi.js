"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.trackServerSignup = exports.trackServerPurchase = exports.dispatchMarketingWebhook = void 0;
/* eslint-disable @typescript-eslint/no-explicit-any */
const crypto_1 = __importDefault(require("crypto"));
const config_1 = __importDefault(require("../../config"));
const settings_model_1 = require("../settings/settings.model");
const sha256 = (value) => {
    const normalized = String(value || '').trim().toLowerCase();
    if (!normalized)
        return undefined;
    return crypto_1.default.createHash('sha256').update(normalized).digest('hex');
};
const normalizePhoneForHash = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits)
        return undefined;
    const e164 = digits.startsWith('01') ? `88${digits}` : digits;
    return sha256(e164);
};
const resolveTrackingIds = () => __awaiter(void 0, void 0, void 0, function* () {
    let metaPixelId = config_1.default.marketing.meta_pixel_id;
    let ga4MeasurementId = config_1.default.marketing.ga4_measurement_id;
    if (!metaPixelId || !ga4MeasurementId) {
        try {
            const settings = yield settings_model_1.Settings.findOne({})
                .select('metaPixelId ga4MeasurementId')
                .lean();
            if (!metaPixelId && (settings === null || settings === void 0 ? void 0 : settings.metaPixelId))
                metaPixelId = settings.metaPixelId;
            if (!ga4MeasurementId && (settings === null || settings === void 0 ? void 0 : settings.ga4MeasurementId)) {
                ga4MeasurementId = settings.ga4MeasurementId;
            }
        }
        catch (_a) {
            // Non-fatal fallback
        }
    }
    return {
        metaPixelId: String(metaPixelId || '').trim(),
        metaAccessToken: String(config_1.default.marketing.meta_capi_access_token || '').trim(),
        metaTestCode: String(config_1.default.marketing.meta_test_event_code || '').trim(),
        ga4MeasurementId: String(ga4MeasurementId || '').trim(),
        ga4ApiSecret: String(config_1.default.marketing.ga4_api_secret || '').trim(),
        webhookUrl: String(config_1.default.marketing.webhook_url || '').trim(),
    };
});
/**
 * Outbound webhook for external marketing automation (SMS, WhatsApp, CRM, n8n/Zapier).
 */
const dispatchMarketingWebhook = (event, data) => __awaiter(void 0, void 0, void 0, function* () {
    const webhookUrl = String(config_1.default.marketing.webhook_url || '').trim();
    if (!webhookUrl)
        return { skipped: true };
    try {
        const res = yield fetch(webhookUrl, {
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
    }
    catch (err) {
        console.warn(`⚠️ Marketing webhook (${event}) failed:`, (err === null || err === void 0 ? void 0 : err.message) || err);
        return { ok: false };
    }
});
exports.dispatchMarketingWebhook = dispatchMarketingWebhook;
/**
 * Fires server-side Meta Conversions API (CAPI) + GA4 Measurement Protocol on confirmed order.
 * Never throws so order confirmation / payment IPN is never blocked.
 */
const trackServerPurchase = (order, requestMeta) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
    if (!order)
        return;
    try {
        const ids = yield resolveTrackingIds();
        const eventId = String(order.marketingEventId || `ord_${order._id}`);
        const orderId = String(order._id || order.id || '');
        const items = Array.isArray(order.items) ? order.items : [];
        const totalValue = Number(order.total) || 0;
        // 1. Meta Conversions API (Purchase)
        if (ids.metaPixelId && ids.metaAccessToken) {
            const userData = {};
            const hashedEmail = sha256((_a = order.user) === null || _a === void 0 ? void 0 : _a.email);
            const hashedPhone = normalizePhoneForHash((_b = order.user) === null || _b === void 0 ? void 0 : _b.phone);
            const hashedName = sha256((_c = order.user) === null || _c === void 0 ? void 0 : _c.name);
            if (hashedEmail)
                userData.em = [hashedEmail];
            if (hashedPhone)
                userData.ph = [hashedPhone];
            if (hashedName)
                userData.fn = [hashedName];
            if ((_d = order.user) === null || _d === void 0 ? void 0 : _d.id)
                userData.external_id = [sha256(String(order.user.id))];
            if ((_e = order.attribution) === null || _e === void 0 ? void 0 : _e.fbp)
                userData.fbp = order.attribution.fbp;
            if ((_f = order.attribution) === null || _f === void 0 ? void 0 : _f.fbc)
                userData.fbc = order.attribution.fbc;
            if (requestMeta === null || requestMeta === void 0 ? void 0 : requestMeta.ip)
                userData.client_ip_address = requestMeta.ip;
            if (requestMeta === null || requestMeta === void 0 ? void 0 : requestMeta.userAgent)
                userData.client_user_agent = requestMeta.userAgent;
            const metaPayload = {
                data: [
                    {
                        event_name: 'Purchase',
                        event_time: Math.floor(Date.now() / 1000),
                        event_id: eventId,
                        action_source: 'website',
                        event_source_url: (requestMeta === null || requestMeta === void 0 ? void 0 : requestMeta.sourceUrl) ||
                            ((_g = order.attribution) === null || _g === void 0 ? void 0 : _g.landingPage) ||
                            config_1.default.client_url.split(',')[0].trim(),
                        user_data: userData,
                        custom_data: {
                            currency: 'BDT',
                            value: totalValue,
                            order_id: orderId,
                            content_type: 'product',
                            num_items: items.reduce((sum, i) => sum + (Number(i.quantity) || 1), 0),
                            contents: items.map((i) => ({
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
            fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(ids.metaPixelId)}/events?access_token=${encodeURIComponent(ids.metaAccessToken)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(metaPayload),
                signal: AbortSignal.timeout(5000),
            }).catch((err) => {
                console.warn('⚠️ Meta CAPI Purchase dispatch failed:', (err === null || err === void 0 ? void 0 : err.message) || err);
            });
        }
        // 2. GA4 Measurement Protocol (purchase)
        if (ids.ga4MeasurementId && ids.ga4ApiSecret) {
            const clientId = String(((_h = order.user) === null || _h === void 0 ? void 0 : _h.id) || '').trim() || `srv.${orderId || Date.now()}`;
            const gaPayload = {
                client_id: clientId,
                user_id: ((_j = order.user) === null || _j === void 0 ? void 0 : _j.id) ? String(order.user.id) : undefined,
                events: [
                    {
                        name: 'purchase',
                        params: {
                            transaction_id: orderId,
                            currency: 'BDT',
                            value: totalValue,
                            shipping: Number(order.deliveryCharge) || 0,
                            coupon: order.couponCode || undefined,
                            items: items.map((i) => ({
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
            fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(ids.ga4MeasurementId)}&api_secret=${encodeURIComponent(ids.ga4ApiSecret)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(gaPayload),
                signal: AbortSignal.timeout(5000),
            }).catch((err) => {
                console.warn('⚠️ GA4 MP purchase dispatch failed:', (err === null || err === void 0 ? void 0 : err.message) || err);
            });
        }
        // 3. Optional Marketing Automation Webhook (SMS/WhatsApp/CRM)
        if (ids.webhookUrl) {
            (0, exports.dispatchMarketingWebhook)('order_confirmed', {
                orderId,
                total: totalValue,
                paymentMethod: order.paymentMethod,
                paymentStatus: order.paymentStatus,
                orderType: order.orderType,
                couponCode: order.couponCode || '',
                customer: {
                    id: (_k = order.user) === null || _k === void 0 ? void 0 : _k.id,
                    name: (_l = order.user) === null || _l === void 0 ? void 0 : _l.name,
                    phone: (_m = order.user) === null || _m === void 0 ? void 0 : _m.phone,
                    email: (_o = order.user) === null || _o === void 0 ? void 0 : _o.email,
                },
                attribution: order.attribution || null,
            }).catch(() => { });
        }
    }
    catch (err) {
        console.warn('⚠️ trackServerPurchase error:', (err === null || err === void 0 ? void 0 : err.message) || err);
    }
});
exports.trackServerPurchase = trackServerPurchase;
/**
 * Fires server-side Meta CompleteRegistration + webhook on new customer signup.
 */
const trackServerSignup = (user) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c;
    if (!user)
        return;
    try {
        const ids = yield resolveTrackingIds();
        const userId = String(user._id || user.id || '');
        if (ids.metaPixelId && ids.metaAccessToken) {
            const userData = {};
            const hashedEmail = sha256(user.email);
            const hashedPhone = normalizePhoneForHash(user.phone);
            const hashedName = sha256(user.name);
            if (hashedEmail)
                userData.em = [hashedEmail];
            if (hashedPhone)
                userData.ph = [hashedPhone];
            if (hashedName)
                userData.fn = [hashedName];
            if (userId)
                userData.external_id = [sha256(userId)];
            if ((_a = user.attribution) === null || _a === void 0 ? void 0 : _a.fbp)
                userData.fbp = user.attribution.fbp;
            if ((_b = user.attribution) === null || _b === void 0 ? void 0 : _b.fbc)
                userData.fbc = user.attribution.fbc;
            const payload = {
                data: [
                    {
                        event_name: 'CompleteRegistration',
                        event_time: Math.floor(Date.now() / 1000),
                        event_id: `reg_${userId || Date.now()}`,
                        action_source: 'website',
                        event_source_url: ((_c = user.attribution) === null || _c === void 0 ? void 0 : _c.landingPage) || config_1.default.client_url.split(',')[0].trim(),
                        user_data: userData,
                    },
                ],
            };
            if (ids.metaTestCode)
                payload.test_event_code = ids.metaTestCode;
            fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(ids.metaPixelId)}/events?access_token=${encodeURIComponent(ids.metaAccessToken)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(5000),
            }).catch(() => { });
        }
        if (ids.webhookUrl) {
            (0, exports.dispatchMarketingWebhook)('user_registered', {
                userId,
                name: user.name,
                phone: user.phone,
                email: user.email,
                membershipId: user.membershipId,
                attribution: user.attribution || null,
            }).catch(() => { });
        }
    }
    catch (_d) {
        // Non-fatal
    }
});
exports.trackServerSignup = trackServerSignup;

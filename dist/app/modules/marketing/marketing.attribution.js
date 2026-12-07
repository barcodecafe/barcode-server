"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeAttribution = exports.marketingAttributionZodSchema = exports.marketingAttributionSchema = void 0;
const mongoose_1 = require("mongoose");
const zod_1 = require("zod");
exports.marketingAttributionSchema = new mongoose_1.Schema({
    utm_source: { type: String, default: '' },
    utm_medium: { type: String, default: '' },
    utm_campaign: { type: String, default: '' },
    utm_term: { type: String, default: '' },
    utm_content: { type: String, default: '' },
    fbclid: { type: String, default: '' },
    gclid: { type: String, default: '' },
    ttclid: { type: String, default: '' },
    referrer: { type: String, default: '' },
    landingPage: { type: String, default: '' },
    fbp: { type: String, default: '' },
    fbc: { type: String, default: '' },
}, { _id: false });
exports.marketingAttributionZodSchema = zod_1.z
    .object({
    utm_source: zod_1.z.string().max(150).optional(),
    utm_medium: zod_1.z.string().max(150).optional(),
    utm_campaign: zod_1.z.string().max(200).optional(),
    utm_term: zod_1.z.string().max(200).optional(),
    utm_content: zod_1.z.string().max(200).optional(),
    fbclid: zod_1.z.string().max(300).optional(),
    gclid: zod_1.z.string().max(300).optional(),
    ttclid: zod_1.z.string().max(300).optional(),
    referrer: zod_1.z.string().max(500).optional(),
    landingPage: zod_1.z.string().max(500).optional(),
    fbp: zod_1.z.string().max(200).optional(),
    fbc: zod_1.z.string().max(300).optional(),
})
    .optional();
/**
 * Sanitize client-supplied attribution object to plain bounded strings.
 */
const sanitizeAttribution = (raw) => {
    if (!raw || typeof raw !== 'object')
        return undefined;
    const fields = [
        'utm_source',
        'utm_medium',
        'utm_campaign',
        'utm_term',
        'utm_content',
        'fbclid',
        'gclid',
        'ttclid',
        'referrer',
        'landingPage',
        'fbp',
        'fbc',
    ];
    const out = {};
    let hasAny = false;
    for (const key of fields) {
        const val = raw[key];
        if (typeof val === 'string' && val.trim()) {
            out[key] = val.trim().slice(0, 500);
            hasAny = true;
        }
    }
    return hasAny ? out : undefined;
};
exports.sanitizeAttribution = sanitizeAttribution;

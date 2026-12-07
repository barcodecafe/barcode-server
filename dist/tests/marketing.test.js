"use strict";
// src/tests/marketing.test.ts
// Automated Tests: Digital Marketing Attribution Sanitization & Robots/SEO Helpers
Object.defineProperty(exports, "__esModule", { value: true });
exports.runMarketingTests = void 0;
const testRunner_1 = require("./testRunner");
const marketing_attribution_1 = require("../app/modules/marketing/marketing.attribution");
const marketing_service_1 = require("../app/modules/marketing/marketing.service");
const runMarketingTests = () => {
    (0, testRunner_1.describe)('Digital Marketing Attribution & SEO Helpers', () => {
        (0, testRunner_1.it)('sanitizes valid UTM and click IDs and drops blank or non-string fields', () => {
            const clean = (0, marketing_attribution_1.sanitizeAttribution)({
                utm_source: '  facebook  ',
                utm_medium: 'cpc',
                utm_campaign: 'ramadan_bogo',
                fbclid: 'IwAR12345',
                utm_term: '   ',
                unexpectedField: 'should_not_pass',
            });
            (0, testRunner_1.expect)(clean).toBeDefined();
            (0, testRunner_1.expect)(clean === null || clean === void 0 ? void 0 : clean.utm_source).toBe('facebook');
            (0, testRunner_1.expect)(clean === null || clean === void 0 ? void 0 : clean.utm_medium).toBe('cpc');
            (0, testRunner_1.expect)(clean === null || clean === void 0 ? void 0 : clean.utm_campaign).toBe('ramadan_bogo');
            (0, testRunner_1.expect)(clean === null || clean === void 0 ? void 0 : clean.fbclid).toBe('IwAR12345');
            (0, testRunner_1.expect)(clean === null || clean === void 0 ? void 0 : clean.utm_term).toBe(undefined);
            (0, testRunner_1.expect)(clean === null || clean === void 0 ? void 0 : clean.unexpectedField).toBe(undefined);
        });
        (0, testRunner_1.it)('returns undefined when attribution payload has no populated values', () => {
            (0, testRunner_1.expect)((0, marketing_attribution_1.sanitizeAttribution)(null)).toBe(undefined);
            (0, testRunner_1.expect)((0, marketing_attribution_1.sanitizeAttribution)({})).toBe(undefined);
            (0, testRunner_1.expect)((0, marketing_attribution_1.sanitizeAttribution)({ utm_source: '   ' })).toBe(undefined);
        });
        (0, testRunner_1.it)('generates valid robots.txt pointing to marketing sitemap and blocking private portals', () => {
            const txt = marketing_service_1.MarketingService.buildRobotsTxtService('https://api.barcoderestaurantgroup.com');
            (0, testRunner_1.expect)(txt.includes('Sitemap: https://api.barcoderestaurantgroup.com/api/marketing/sitemap.xml')).toBe(true);
            (0, testRunner_1.expect)(txt.includes('Disallow: /admin')).toBe(true);
            (0, testRunner_1.expect)(txt.includes('Disallow: /checkout')).toBe(true);
        });
    });
};
exports.runMarketingTests = runMarketingTests;

// src/tests/marketing.test.ts
// Automated Tests: Digital Marketing Attribution Sanitization & Robots/SEO Helpers

import { describe, it, expect } from './testRunner';
import { sanitizeAttribution } from '../app/modules/marketing/marketing.attribution';
import { MarketingService } from '../app/modules/marketing/marketing.service';

export const runMarketingTests = () => {
  describe('Digital Marketing Attribution & SEO Helpers', () => {
    it('sanitizes valid UTM and click IDs and drops blank or non-string fields', () => {
      const clean = sanitizeAttribution({
        utm_source: '  facebook  ',
        utm_medium: 'cpc',
        utm_campaign: 'ramadan_bogo',
        fbclid: 'IwAR12345',
        utm_term: '   ',
        unexpectedField: 'should_not_pass',
      });

      expect(clean).toBeDefined();
      expect(clean?.utm_source).toBe('facebook');
      expect(clean?.utm_medium).toBe('cpc');
      expect(clean?.utm_campaign).toBe('ramadan_bogo');
      expect(clean?.fbclid).toBe('IwAR12345');
      expect(clean?.utm_term).toBe(undefined);
      expect((clean as any)?.unexpectedField).toBe(undefined);
    });

    it('returns undefined when attribution payload has no populated values', () => {
      expect(sanitizeAttribution(null)).toBe(undefined);
      expect(sanitizeAttribution({})).toBe(undefined);
      expect(sanitizeAttribution({ utm_source: '   ' })).toBe(undefined);
    });

    it('generates valid robots.txt pointing to marketing sitemap and blocking private portals', () => {
      const txt = MarketingService.buildRobotsTxtService('https://api.barcoderestaurantgroup.com');
      expect(txt.includes('Sitemap: https://api.barcoderestaurantgroup.com/api/marketing/sitemap.xml')).toBe(true);
      expect(txt.includes('Disallow: /admin')).toBe(true);
      expect(txt.includes('Disallow: /checkout')).toBe(true);
    });
  });
};

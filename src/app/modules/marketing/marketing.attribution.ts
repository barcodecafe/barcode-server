import { Schema } from 'mongoose';
import { z } from 'zod';

export interface IMarketingAttribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  fbclid?: string;
  gclid?: string;
  ttclid?: string;
  referrer?: string;
  landingPage?: string;
  fbp?: string;
  fbc?: string;
}

export const marketingAttributionSchema = new Schema<IMarketingAttribution>(
  {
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
  },
  { _id: false },
);

export const marketingAttributionZodSchema = z
  .object({
    utm_source: z.string().max(150).optional(),
    utm_medium: z.string().max(150).optional(),
    utm_campaign: z.string().max(200).optional(),
    utm_term: z.string().max(200).optional(),
    utm_content: z.string().max(200).optional(),
    fbclid: z.string().max(300).optional(),
    gclid: z.string().max(300).optional(),
    ttclid: z.string().max(300).optional(),
    referrer: z.string().max(500).optional(),
    landingPage: z.string().max(500).optional(),
    fbp: z.string().max(200).optional(),
    fbc: z.string().max(300).optional(),
  })
  .optional();

/**
 * Sanitize client-supplied attribution object to plain bounded strings.
 */
export const sanitizeAttribution = (raw: any): IMarketingAttribution | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const fields: (keyof IMarketingAttribution)[] = [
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
  const out: IMarketingAttribution = {};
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

import { Schema, model } from 'mongoose';

export type FreeDeliveryScope = 'all' | 'min_amount' | 'categories' | 'dishes' | 'areas';

export interface ISettings {
  logoLight: string;
  logoDark: string;
  paymentBanner: string;
  paymentBannerFit: 'contain' | 'cover';
  footerDescription: string;
  footerAddress: string;
  footerPhone: string;
  footerEmail: string;
  footerFacebook: string;
  footerInstagram: string;
  footerTwitter: string;

  // 🚚 Free Delivery Campaign Settings
  freeDeliveryEnabled: boolean;
  freeDeliveryScope: FreeDeliveryScope;
  freeDeliveryMinOrder: number;
  freeDeliveryCategories: string[];
  freeDeliveryDishIds: number[];
  freeDeliveryAreas: string[];
  freeDeliveryBannerText: string;
  freeDeliveryShowBanner: boolean;

  // 📢 Global Maintenance / Announcement Ticker Notice
  maintenanceNoticeEnabled: boolean;
  maintenanceNoticeText: string;

  // 🎁 Loyalty Rewards Settings
  loyaltyRedemptionEnabled: boolean;

  // 🛍️ Order Fulfillment Mode Control (Home Delivery is always default)
  selfPickupEnabled: boolean;

  // 📊 Digital Marketing & Analytics (Public client-side IDs & verification tags only)
  gtmId: string;
  ga4MeasurementId: string;
  metaPixelId: string;
  tiktokPixelId: string;
  clarityProjectId: string;
  googleSiteVerification: string;
  facebookDomainVerification: string;
}

export const DEFAULT_SETTINGS: ISettings = {
  logoLight: '',
  logoDark: '',
  paymentBanner: '',
  paymentBannerFit: 'contain',
  footerDescription:
    'Experience the art of modern dining at Barcode. We blend culinary innovation with premium atmospheres across all our branches.',
  footerAddress:
    'Head Office: N. Muhammad Engineering Industries Ltd, 220/250 Paschim Sholoshahar, CDA Avenue, Muradpur, Chattogram-4212',
  footerPhone: '09642-140140',
  footerEmail: 'contact@barcoderestaurant.com',
  footerFacebook: 'https://facebook.com',
  footerInstagram: 'https://instagram.com',
  footerTwitter: 'https://twitter.com',

  // 🚚 Free Delivery Campaign Defaults
  freeDeliveryEnabled: false,
  freeDeliveryScope: 'all',
  freeDeliveryMinOrder: 0,
  freeDeliveryCategories: [],
  freeDeliveryDishIds: [],
  freeDeliveryAreas: [],
  freeDeliveryBannerText: '🎉 Special Offer: Free Delivery on all orders today!',
  freeDeliveryShowBanner: true,

  // 📢 Global Maintenance / Announcement Ticker Notice Defaults
  maintenanceNoticeEnabled: true,
  maintenanceNoticeText:
    '⚠️ Notice: Our displayed products are not for sale (uploaded strictly for experimental purposes). Also, we are updating our server system right now, so some features might be slower than usual!',

  // 🎁 Loyalty Rewards Settings Defaults
  loyaltyRedemptionEnabled: false,

  // 🛍️ Order Fulfillment Mode Defaults (Home Delivery is default; Self-Pickup off by default)
  selfPickupEnabled: false,

  // 📊 Digital Marketing & Analytics Defaults
  gtmId: '',
  ga4MeasurementId: '',
  metaPixelId: '',
  tiktokPixelId: '',
  clarityProjectId: '',
  googleSiteVerification: '',
  facebookDomainVerification: '',
};

const settingsSchema = new Schema<ISettings>(
  {
    logoLight: { type: String, default: '' },
    logoDark: { type: String, default: '' },
    paymentBanner: { type: String, default: '' },
    paymentBannerFit: {
      type: String,
      enum: ['contain', 'cover'],
      default: 'contain',
    },
    footerDescription: { type: String, default: DEFAULT_SETTINGS.footerDescription },
    footerAddress: { type: String, default: DEFAULT_SETTINGS.footerAddress },
    footerPhone: { type: String, default: DEFAULT_SETTINGS.footerPhone },
    footerEmail: { type: String, default: DEFAULT_SETTINGS.footerEmail },
    footerFacebook: { type: String, default: DEFAULT_SETTINGS.footerFacebook },
    footerInstagram: { type: String, default: DEFAULT_SETTINGS.footerInstagram },
    footerTwitter: { type: String, default: DEFAULT_SETTINGS.footerTwitter },

    // 🚚 Free Delivery Campaign Fields
    freeDeliveryEnabled: { type: Boolean, default: false },
    freeDeliveryScope: {
      type: String,
      enum: ['all', 'min_amount', 'categories', 'dishes', 'areas'],
      default: 'all',
    },
    freeDeliveryMinOrder: { type: Number, default: 0, min: 0 },
    freeDeliveryCategories: { type: [String], default: [] },
    freeDeliveryDishIds: { type: [Number], default: [] },
    freeDeliveryAreas: { type: [String], default: [] },
    freeDeliveryBannerText: {
      type: String,
      default: DEFAULT_SETTINGS.freeDeliveryBannerText,
    },
    freeDeliveryShowBanner: { type: Boolean, default: true },

    // 📢 Global Maintenance / Announcement Ticker Notice
    maintenanceNoticeEnabled: { type: Boolean, default: true },
    maintenanceNoticeText: {
      type: String,
      default: DEFAULT_SETTINGS.maintenanceNoticeText,
    },

    // 🎁 Loyalty Rewards Settings
    loyaltyRedemptionEnabled: { type: Boolean, default: false },

    // 🛍️ Order Fulfillment Mode Control
    selfPickupEnabled: { type: Boolean, default: false },

    // 📊 Digital Marketing & Analytics
    gtmId: { type: String, default: '' },
    ga4MeasurementId: { type: String, default: '' },
    metaPixelId: { type: String, default: '' },
    tiktokPixelId: { type: String, default: '' },
    clarityProjectId: { type: String, default: '' },
    googleSiteVerification: { type: String, default: '' },
    facebookDomainVerification: { type: String, default: '' },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: any) {
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

export const Settings = model<ISettings>('Settings', settingsSchema);

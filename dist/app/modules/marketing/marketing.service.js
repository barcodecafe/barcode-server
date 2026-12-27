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
exports.MarketingService = void 0;
/* eslint-disable @typescript-eslint/no-explicit-any */
// @ts-ignore
const web_push_1 = __importDefault(require("web-push"));
const config_1 = __importDefault(require("../../config"));
const food_model_1 = require("../food/food.model");
const brand_model_1 = require("../brand/brand.model");
const branch_model_1 = require("../branch/branch.model");
const order_model_1 = require("../order/order.model");
const user_model_1 = require("../user/user.model");
const settings_model_1 = require("../settings/settings.model");
const notification_model_1 = require("../notification/notification.model");
const order_interface_1 = require("../order/order.interface");
const marketing_capi_1 = require("./marketing.capi");
const getPrimaryClientOrigin = (overrideOrigin) => {
    if (overrideOrigin && /^https?:\/\//i.test(overrideOrigin)) {
        return overrideOrigin.replace(/\/+$/, '');
    }
    const first = String(config_1.default.client_url || 'http://localhost:5173')
        .split(',')[0]
        .trim()
        .replace(/\/+$/, '');
    return first || 'http://localhost:5173';
};
const escapeXml = (str) => String(str !== null && str !== void 0 ? str : '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
const computeSalePrice = (food) => {
    const base = Number(food === null || food === void 0 ? void 0 : food.price) || 0;
    if ((food === null || food === void 0 ? void 0 : food.discountType) === 'flat') {
        const off = Number(food === null || food === void 0 ? void 0 : food.discountAmount) || 0;
        return Math.max(0, base - off);
    }
    const pct = Number(food === null || food === void 0 ? void 0 : food.discountPct) || 0;
    if (pct > 0) {
        return Math.max(0, Math.round(base * (1 - pct / 100)));
    }
    return base;
};
const isDiscountActiveNow = (food) => {
    const now = Date.now();
    if ((food === null || food === void 0 ? void 0 : food.discountStartDate) && new Date(food.discountStartDate).getTime() > now)
        return false;
    if ((food === null || food === void 0 ? void 0 : food.discountEndDate) && new Date(food.discountEndDate).getTime() < now)
        return false;
    return computeSalePrice(food) < (Number(food === null || food === void 0 ? void 0 : food.price) || 0);
};
const buildSitemapXmlService = (originOverride) => __awaiter(void 0, void 0, void 0, function* () {
    const baseUrl = getPrimaryClientOrigin(originOverride);
    const today = new Date().toISOString().split('T')[0];
    const [foods, brands, branches] = yield Promise.all([
        food_model_1.Food.find({ isActive: { $ne: false } })
            .select('id updatedAt')
            .lean(),
        brand_model_1.Brand.find({ isActive: { $ne: false } })
            .select('slug updatedAt')
            .lean(),
        branch_model_1.Branch.find({}).select('id updatedAt').lean(),
    ]);
    const staticPaths = [
        { path: '/', priority: '1.0', changefreq: 'daily' },
        { path: '/menu', priority: '0.9', changefreq: 'daily' },
        { path: '/brands', priority: '0.8', changefreq: 'weekly' },
        { path: '/branches', priority: '0.8', changefreq: 'weekly' },
        { path: '/about', priority: '0.6', changefreq: 'monthly' },
        { path: '/privacy-policy', priority: '0.3', changefreq: 'yearly' },
        { path: '/terms-of-service', priority: '0.3', changefreq: 'yearly' },
    ];
    const urlNodes = [];
    const pushUrl = (loc, lastmod, changefreq = 'weekly', priority = '0.7') => {
        const modDate = lastmod ? new Date(lastmod).toISOString().split('T')[0] : today;
        urlNodes.push(`  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${modDate}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`);
    };
    for (const s of staticPaths) {
        pushUrl(`${baseUrl}${s.path}`, today, s.changefreq, s.priority);
    }
    for (const b of brands) {
        if (!(b === null || b === void 0 ? void 0 : b.slug))
            continue;
        const slug = encodeURIComponent(String(b.slug));
        pushUrl(`${baseUrl}/brands/${slug}`, b.updatedAt, 'weekly', '0.8');
        pushUrl(`${baseUrl}/brands/${slug}/menu`, b.updatedAt, 'daily', '0.8');
        pushUrl(`${baseUrl}/brands/${slug}/branches`, b.updatedAt, 'weekly', '0.7');
    }
    for (const br of branches) {
        if ((br === null || br === void 0 ? void 0 : br.id) === undefined || (br === null || br === void 0 ? void 0 : br.id) === null)
            continue;
        pushUrl(`${baseUrl}/branches/${br.id}`, br.updatedAt, 'weekly', '0.7');
    }
    for (const f of foods) {
        if ((f === null || f === void 0 ? void 0 : f.id) === undefined || (f === null || f === void 0 ? void 0 : f.id) === null)
            continue;
        pushUrl(`${baseUrl}/dish/${f.id}`, f.updatedAt, 'daily', '0.8');
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlNodes.join('\n')}\n</urlset>`;
});
const buildRobotsTxtService = (apiBaseOverride) => {
    const apiBase = (apiBaseOverride || config_1.default.server_url_explicit || getPrimaryClientOrigin())
        .replace(/\/+$/, '');
    const sitemapUrl = `${apiBase}/api/marketing/sitemap.xml`;
    return [
        'User-agent: *',
        'Allow: /',
        'Disallow: /admin',
        'Disallow: /rider',
        'Disallow: /profile',
        'Disallow: /checkout',
        'Disallow: /payment/',
        'Disallow: /order-tracking/',
        `Sitemap: ${sitemapUrl}`,
        '',
    ].join('\n');
};
const buildCatalogItems = (originOverride) => __awaiter(void 0, void 0, void 0, function* () {
    const baseUrl = getPrimaryClientOrigin(originOverride);
    const foods = yield food_model_1.Food.find({ isActive: { $ne: false } })
        .sort({ popular: -1, id: 1 })
        .lean();
    return foods.map((food) => {
        const regularPrice = Number(food.price) || 0;
        const salePrice = isDiscountActiveNow(food) ? computeSalePrice(food) : null;
        const inStock = food.isAvailable !== false && (food.stock === null || food.stock === undefined || Number(food.stock) > 0);
        const link = `${baseUrl}/dish/${food.id}`;
        const rawImage = String(food.image || '').trim();
        const imageLink = rawImage.startsWith('http')
            ? rawImage
            : rawImage
                ? `${baseUrl}${rawImage.startsWith('/') ? '' : '/'}${rawImage}`
                : `${baseUrl}/B.png`;
        return {
            id: String(food.id),
            title: String(food.name || 'Signature Dish'),
            description: String(food.description || `${food.name} from Barcode Restaurant Group`).slice(0, 5000),
            link,
            image_link: imageLink,
            availability: inStock ? 'in stock' : 'out of stock',
            condition: 'new',
            price: `${regularPrice.toFixed(2)} BDT`,
            sale_price: salePrice !== null ? `${salePrice.toFixed(2)} BDT` : null,
            regularPrice,
            effectivePrice: salePrice !== null ? salePrice : regularPrice,
            brand: 'Barcode Restaurant Group',
            product_type: String(food.category || 'Food'),
            rating: Number(food.rating) || 4.5,
            offerType: food.offerType || 'none',
        };
    });
});
const buildCatalogFeedXmlService = (originOverride) => __awaiter(void 0, void 0, void 0, function* () {
    const baseUrl = getPrimaryClientOrigin(originOverride);
    const items = yield buildCatalogItems(baseUrl);
    const itemXml = items
        .map((item) => {
        const saleNode = item.sale_price
            ? `\n      <g:sale_price>${escapeXml(item.sale_price)}</g:sale_price>`
            : '';
        return `    <item>
      <g:id>${escapeXml(item.id)}</g:id>
      <g:title>${escapeXml(item.title)}</g:title>
      <g:description>${escapeXml(item.description)}</g:description>
      <g:link>${escapeXml(item.link)}</g:link>
      <g:image_link>${escapeXml(item.image_link)}</g:image_link>
      <g:availability>${item.availability}</g:availability>
      <g:condition>${item.condition}</g:condition>
      <g:price>${escapeXml(item.price)}</g:price>${saleNode}
      <g:brand>${escapeXml(item.brand)}</g:brand>
      <g:product_type>${escapeXml(item.product_type)}</g:product_type>
    </item>`;
    })
        .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">
  <channel>
    <title>Barcode Restaurant Group — Menu Catalog</title>
    <link>${escapeXml(baseUrl)}</link>
    <description>Official food catalog feed for Meta Commerce and Google Merchant Center</description>
${itemXml}
  </channel>
</rss>`;
});
const getAttributionReportService = (...args_1) => __awaiter(void 0, [...args_1], void 0, function* (days = 30) {
    const safeDays = Math.min(365, Math.max(1, Number(days) || 30));
    const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);
    const liveFilter = {
        createdAt: { $gte: since },
        status: { $nin: [order_interface_1.AWAITING_PAYMENT, 'Cancelled', 'Rejected', 'REJECTED'] },
        $or: [
            { paymentMethod: 'cod' },
            { paymentStatus: 'Paid' },
            { paymentMethod: { $exists: false } },
        ],
    };
    const [bySourceCampaign, byCoupon, signupsBySource, totals] = yield Promise.all([
        order_model_1.Order.aggregate([
            { $match: liveFilter },
            {
                $group: {
                    _id: {
                        source: { $ifNull: ['$attribution.utm_source', 'direct'] },
                        medium: { $ifNull: ['$attribution.utm_medium', 'none'] },
                        campaign: { $ifNull: ['$attribution.utm_campaign', 'organic'] },
                    },
                    orders: { $sum: 1 },
                    revenue: { $sum: '$total' },
                    avgOrderValue: { $avg: '$total' },
                },
            },
            { $sort: { revenue: -1, orders: -1 } },
            { $limit: 50 },
        ]),
        order_model_1.Order.aggregate([
            { $match: Object.assign(Object.assign({}, liveFilter), { couponCode: { $nin: ['', null] } }) },
            {
                $group: {
                    _id: '$couponCode',
                    orders: { $sum: 1 },
                    revenue: { $sum: '$total' },
                    totalDiscount: { $sum: '$discount' },
                },
            },
            { $sort: { orders: -1 } },
            { $limit: 25 },
        ]),
        user_model_1.User.aggregate([
            { $match: { createdAt: { $gte: since }, role: 'user', isDeleted: { $ne: true } } },
            {
                $group: {
                    _id: { $ifNull: ['$attribution.utm_source', 'direct'] },
                    signups: { $sum: 1 },
                },
            },
            { $sort: { signups: -1 } },
            { $limit: 20 },
        ]),
        order_model_1.Order.aggregate([
            { $match: liveFilter },
            {
                $group: {
                    _id: null,
                    totalOrders: { $sum: 1 },
                    totalRevenue: { $sum: '$total' },
                    attributedOrders: {
                        $sum: {
                            $cond: [
                                {
                                    $or: [
                                        { $gt: [{ $strLenCP: { $ifNull: ['$attribution.utm_source', ''] } }, 0] },
                                        { $gt: [{ $strLenCP: { $ifNull: ['$attribution.fbclid', ''] } }, 0] },
                                        { $gt: [{ $strLenCP: { $ifNull: ['$attribution.gclid', ''] } }, 0] },
                                        { $gt: [{ $strLenCP: { $ifNull: ['$attribution.ttclid', ''] } }, 0] },
                                    ],
                                },
                                1,
                                0,
                            ],
                        },
                    },
                },
            },
        ]),
    ]);
    return {
        periodDays: safeDays,
        summary: totals[0] || { totalOrders: 0, totalRevenue: 0, attributedOrders: 0 },
        campaigns: bySourceCampaign.map((row) => {
            var _a, _b, _c;
            return ({
                source: ((_a = row._id) === null || _a === void 0 ? void 0 : _a.source) || 'direct',
                medium: ((_b = row._id) === null || _b === void 0 ? void 0 : _b.medium) || 'none',
                campaign: ((_c = row._id) === null || _c === void 0 ? void 0 : _c.campaign) || 'organic',
                orders: row.orders,
                revenue: Math.round(row.revenue || 0),
                avgOrderValue: Math.round(row.avgOrderValue || 0),
            });
        }),
        coupons: byCoupon.map((c) => ({
            code: c._id,
            orders: c.orders,
            revenue: Math.round(c.revenue || 0),
            totalDiscount: Math.round(c.totalDiscount || 0),
        })),
        signupsBySource: signupsBySource.map((s) => ({
            source: s._id || 'direct',
            signups: s.signups,
        })),
    };
});
const getAbandonedCheckoutsService = (...args_1) => __awaiter(void 0, [...args_1], void 0, function* (hours = 48) {
    const safeHours = Math.min(720, Math.max(1, Number(hours) || 48));
    const now = Date.now();
    const minAge = new Date(now - 15 * 60 * 1000); // older than 15 mins so active payers aren't flagged
    const maxAge = new Date(now - safeHours * 60 * 60 * 1000);
    const abandoned = yield order_model_1.Order.find({
        createdAt: { $gte: maxAge, $lte: minAge },
        $or: [
            { status: order_interface_1.AWAITING_PAYMENT },
            { paymentStatus: { $in: ['Failed', 'Cancelled'] } },
        ],
    })
        .select('user items total subtotal couponCode paymentMethod paymentStatus status attribution createdAt')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();
    return abandoned.map((o) => {
        var _a, _b, _c;
        return ({
            orderId: String(o._id),
            customerName: ((_a = o.user) === null || _a === void 0 ? void 0 : _a.name) || '',
            customerPhone: ((_b = o.user) === null || _b === void 0 ? void 0 : _b.phone) || '',
            customerEmail: ((_c = o.user) === null || _c === void 0 ? void 0 : _c.email) || '',
            total: o.total,
            itemCount: Array.isArray(o.items) ? o.items.length : 0,
            items: (o.items || []).map((i) => ({ name: i.name, quantity: i.quantity, price: i.price })),
            paymentStatus: o.paymentStatus,
            status: o.status,
            attribution: o.attribution || null,
            createdAt: o.createdAt,
        });
    });
});
const broadcastMarketingService = (payload) => __awaiter(void 0, void 0, void 0, function* () {
    const title = String(payload.title || '').trim();
    const body = String(payload.body || '').trim();
    if (!title || !body) {
        const err = new Error('Broadcast title and body are required');
        err.status = 400;
        throw err;
    }
    const filter = {};
    if (Array.isArray(payload.userIds) && payload.userIds.length > 0) {
        filter.userId = { $in: payload.userIds };
    }
    else if (Array.isArray(payload.targetRoles) && payload.targetRoles.length > 0) {
        filter.role = { $in: payload.targetRoles.map((r) => String(r).toLowerCase().trim()) };
    }
    else {
        filter.role = { $in: ['user', 'customer', 'guest'] };
    }
    let pushSent = 0;
    let pushTotal = 0;
    if (config_1.default.vapid.public_key && config_1.default.vapid.private_key) {
        const subs = yield notification_model_1.PushSubscription.find(filter).lean();
        pushTotal = subs.length;
        const notificationPayload = JSON.stringify({
            title,
            body,
            url: payload.url || '/menu',
            tag: `promo-${Date.now()}`,
        });
        const results = yield Promise.allSettled(subs.map((subDoc) => __awaiter(void 0, void 0, void 0, function* () {
            try {
                yield web_push_1.default.sendNotification(subDoc.subscription, notificationPayload, {
                    TTL: 60 * 60 * 12,
                });
            }
            catch (err) {
                if ((err === null || err === void 0 ? void 0 : err.statusCode) === 410 || (err === null || err === void 0 ? void 0 : err.statusCode) === 404) {
                    yield notification_model_1.PushSubscription.deleteOne({ _id: subDoc._id });
                }
                throw err;
            }
        })));
        pushSent = results.filter((r) => r.status === 'fulfilled').length;
    }
    const webhookResult = yield (0, marketing_capi_1.dispatchMarketingWebhook)('marketing_broadcast', {
        title,
        body,
        url: payload.url || '/menu',
        targetRoles: payload.targetRoles || ['user'],
        userIds: payload.userIds || [],
    });
    return {
        pushSent,
        pushTotal,
        webhookDispatched: Boolean(webhookResult === null || webhookResult === void 0 ? void 0 : webhookResult.ok),
    };
});
const getMarketingStatusService = () => __awaiter(void 0, void 0, void 0, function* () {
    const settings = yield settings_model_1.Settings.findOne({})
        .select('gtmId ga4MeasurementId metaPixelId tiktokPixelId clarityProjectId googleSiteVerification facebookDomainVerification maintenanceNoticeEnabled')
        .lean();
    const [pushSubscribers, activeFoodsCount] = yield Promise.all([
        notification_model_1.PushSubscription.countDocuments({}),
        food_model_1.Food.countDocuments({ isActive: { $ne: false } }),
    ]);
    return {
        clientPixels: {
            gtmId: (settings === null || settings === void 0 ? void 0 : settings.gtmId) || '',
            ga4MeasurementId: (settings === null || settings === void 0 ? void 0 : settings.ga4MeasurementId) || config_1.default.marketing.ga4_measurement_id || '',
            metaPixelId: (settings === null || settings === void 0 ? void 0 : settings.metaPixelId) || config_1.default.marketing.meta_pixel_id || '',
            tiktokPixelId: (settings === null || settings === void 0 ? void 0 : settings.tiktokPixelId) || '',
            clarityProjectId: (settings === null || settings === void 0 ? void 0 : settings.clarityProjectId) || '',
            googleSiteVerification: (settings === null || settings === void 0 ? void 0 : settings.googleSiteVerification) || '',
            facebookDomainVerification: (settings === null || settings === void 0 ? void 0 : settings.facebookDomainVerification) || '',
        },
        serverSideApis: {
            metaCapiConfigured: Boolean(((settings === null || settings === void 0 ? void 0 : settings.metaPixelId) || config_1.default.marketing.meta_pixel_id) &&
                config_1.default.marketing.meta_capi_access_token),
            ga4MeasurementProtocolConfigured: Boolean(((settings === null || settings === void 0 ? void 0 : settings.ga4MeasurementId) || config_1.default.marketing.ga4_measurement_id) &&
                config_1.default.marketing.ga4_api_secret),
            webhookConfigured: Boolean(config_1.default.marketing.webhook_url),
            webPushConfigured: Boolean(config_1.default.vapid.public_key && config_1.default.vapid.private_key),
        },
        stats: {
            pushSubscribers,
            activeCatalogItems: activeFoodsCount,
            maintenanceNoticeEnabled: Boolean(settings === null || settings === void 0 ? void 0 : settings.maintenanceNoticeEnabled),
        },
        endpoints: {
            sitemapXml: '/api/marketing/sitemap.xml',
            robotsTxt: '/api/marketing/robots.txt',
            catalogFeedXml: '/api/marketing/feed.xml',
            catalogFeedJson: '/api/marketing/feed.json',
        },
    };
});
exports.MarketingService = {
    buildSitemapXmlService,
    buildRobotsTxtService,
    buildCatalogItems,
    buildCatalogFeedXmlService,
    getAttributionReportService,
    getAbandonedCheckoutsService,
    broadcastMarketingService,
    getMarketingStatusService,
};

import cors, { CorsOptions } from 'cors';
import express, { Application, NextFunction, Request, Response } from 'express';
import path from 'path';
import helmet from 'helmet';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import mongoSanitize from 'express-mongo-sanitize';
import jwt from 'jsonwebtoken';

import config from './app/config';
import { AuthRoutes } from './app/modules/auth/auth.routes';
import { UserRoutes } from './app/modules/user/user.routes';
import { FoodRoutes } from './app/modules/food/food.routes';
import { BranchRoutes } from './app/modules/branch/branch.routes';
import { BrandRoutes } from './app/modules/brand/brand.routes';
import { RegionRoutes } from './app/modules/region/region.routes';
import { CouponRoutes } from './app/modules/coupon/coupon.routes';
import { OrderRoutes } from './app/modules/order/order.routes';
import { HeroRoutes } from './app/modules/hero/hero.routes';
import { AboutRoutes } from './app/modules/about/about.routes';
import { SettingsRoutes } from './app/modules/settings/settings.routes';
import { PolicyRoutes } from './app/modules/policy/policy.routes';
import { RiderRoutes } from './app/modules/rider/rider.routes';
import { RiderApplicationRoutes } from './app/modules/riderApplication/riderApplication.routes';
import { AnalyticsRoutes } from './app/modules/analytics/analytics.routes';
import { PaymentRoutes } from './app/modules/payment/payment.routes';
import { FavoritesRoutes } from './app/modules/favorites/favorites.routes';
import { SearchRoutes } from './app/modules/search/search.routes';
import { ImageRoutes } from './app/modules/images/images.routes';
import { ReviewRoutes } from './app/modules/review/review.routes';
import { FeedbackRoutes } from './app/modules/feedback/feedback.routes';
import { AddonRoutes } from './app/modules/addon/addon.routes';
import { CategoryRoutes } from './app/modules/category/category.routes';
import { NotificationRoutes } from './app/modules/notification/notification.routes';
import { MarketingRoutes } from './app/modules/marketing/marketing.routes';
import { MarketingController } from './app/modules/marketing/marketing.controller';
import { SwaggerRoutes } from './app/docs/swagger.routes';
import globalErrorHandler from './app/middlewares/globalErrorHandler';

const app: Application = express();

// 🔁 Behind a reverse proxy (Coolify / nginx / Traefik), req.ip is the PROXY's
// address unless this is set — which made every rate limiter below key on a
// single IP, so the whole site shared one 500-request budget and one busy rider
// could 429 every other user.
//
// Defaults to one hop (Coolify/Traefik). Override with TRUST_PROXY if a CDN
// sits in front as well — see the note in config/index.ts.
app.set('trust proxy', config.trust_proxy);

// ✅ Security: Helmet (HTTP headers)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  }),
);

// ✅ Security: CORS
export const allowedOrigins: (string | RegExp)[] = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
  'https://www.barcoderestaurantgroup.com',
  'https://barcoderestaurantgroup.com',
];
// Production frontend URL(s) from env — comma-separated, e.g. CLIENT_URL=https://app.example.com,https://www.example.com
if (config.client_url) {
  config.client_url.split(',').forEach((o) => {
    const trimmed = o.trim().replace(/\/+$/, '');
    if (trimmed && !allowedOrigins.includes(trimmed)) {
      allowedOrigins.push(trimmed);
    }
  });
}
const corsOptions: CorsOptions = {
  origin: allowedOrigins,
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  credentials: true,
};
app.use(cors(corsOptions));

// 🔁 Restore the /api path prefix when a reverse proxy has stripped it.
//
// Serving this API from https://<domain>/api makes the proxy forward /branches
// instead of /api/branches, so every route 404s with "Cannot GET /branches".
// Restoring the prefix here lets the same build run at a domain root or behind a
// path prefix without caring which.
//
// This matters beyond convenience: SSLCommerz's firewall rejects a payment
// session whose callback URLs are on an unregistered host, so the API has to be
// reachable on the registered domain — which is exactly the path-prefix setup.
//
// Everything the app serves outside /api is listed here and passes through
// untouched; anything else is assumed to be an API call missing its prefix.
// `/health` is listed so load-balancer probes don't get rewritten into
// `/api/health`, 404, and burn a slot in the rate limiter below.
const PROXY_PASSTHROUGH_PREFIXES = ['/api', '/uploads', '/health', '/favicon.ico', '/api-docs', '/sitemap.xml', '/robots.txt'];
app.use((req: Request, _res: Response, next: NextFunction) => {
  const isRoot = req.url === '/' || req.url.startsWith('/?');
  const isPassthrough = PROXY_PASSTHROUGH_PREFIXES.some(
    (p) => req.url === p || req.url.startsWith(`${p}/`) || req.url.startsWith(`${p}?`),
  );
  if (!isRoot && !isPassthrough) req.url = `/api${req.url}`;
  next();
});

// ✅ Security: Rate Limiting (global)
//
// Keyed per authenticated USER, falling back to IP for anonymous traffic. IP
// alone is the wrong unit here: riders and staff routinely share one mobile
// carrier NAT or one office connection, so an IP-only budget let one person's
// dashboard lock out everyone behind the same address. The token is verified
// (not just decoded) so nobody can mint fresh buckets with a forged `sub`.
const rateLimitKey = (req: Request): string => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], config.jwt.access_secret) as {
        _id?: string;
      };
      if (decoded?._id) return `u:${decoded._id}`;
    } catch {
      // fall through to IP — an invalid token is anonymous traffic
    }
  }
  // ipKeyGenerator normalizes IPv6 into a /64 subnet so a single host can't
  // rotate through its address space to get unlimited buckets.
  return `ip:${ipKeyGenerator(req.ip ?? '')}`;
};

// The public catalogue: read-only, non-sensitive, identical for every visitor.
//
// These are the endpoints an anonymous customer hits just to look at the menu,
// so they must not share the same budget as real API traffic. A soak test made
// the problem concrete: behind one IP — which is what a mobile carrier NAT
// looks like — anonymous visitors exhausted the shared allowance and every
// subsequent one got a 429, while logged-in users (keyed per user) sailed
// through untouched. That is a smaller replay of the original bug.
//
// They get a much larger allowance and a short cache lifetime, so a customer
// browsing the menu costs the server almost nothing.
const PUBLIC_CATALOGUE = [
  '/api/foods',
  '/api/branches',
  '/api/brands',
  '/api/regions',
  '/api/hero-slides',
  '/api/about',
  '/api/settings',
  '/api/policies',
  '/api/marketing/sitemap.xml',
  '/api/marketing/robots.txt',
  '/api/marketing/feed.xml',
  '/api/marketing/feed.json',
];

const isPublicCatalogueRead = (req: Request): boolean =>
  req.method === 'GET' && PUBLIC_CATALOGUE.some((p) => req.originalUrl.startsWith(p));

// 60s is a deliberate compromise: long enough that a customer clicking through
// the menu re-reads from cache instead of the server, short enough that an
// admin's edit shows up while they are still looking at it.
// Exclude /api/settings so live feature toggles (Self-Pickup, Free Delivery, Notice)
// propagate immediately without a 60s-360s stale browser cache.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (isPublicCatalogueRead(req) && !req.originalUrl.startsWith('/api/settings')) {
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  }
  next();
});

const catalogueLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 6000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  message: { success: false, message: 'Too many requests. Please try again later.' },
});
app.use(PUBLIC_CATALOGUE, (req: Request, res: Response, next: NextFunction) =>
  req.method === 'GET' ? catalogueLimiter(req, res, next) : next(),
);

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1500,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  // CORS preflights carry no credentials and do no work — counting them just
  // halves everyone's real budget.
  //
  // /api/images is skipped for the same reason a CDN would not count static
  // files: one menu page legitimately requests twenty of them, they are
  // immutable and browser-cached after the first visit, and charging them
  // against the same budget as real API calls would lock a browsing customer
  // out of the site they are trying to order from.
  //
  // Public catalogue reads are metered by catalogueLimiter above instead, so
  // they are skipped here rather than counted twice.
  skip: (req) =>
    req.method === 'OPTIONS' || req.path.startsWith('/images/') || isPublicCatalogueRead(req),
  message: { success: false, message: 'Too many requests. Please try again later.' },
});
app.use('/api', globalLimiter);

// ✅ Security: the gateway's fail/cancel return URLs must stay public, but each
// call can cost us an outbound verification request to SSLCommerz. Cap them so
// an anonymous caller can't burn the merchant's gateway quota. A real customer
// hits these at most a couple of times per checkout.
const gatewayReturnLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again later.' },
});
app.use('/api/payments/fail', gatewayReturnLimiter);
app.use('/api/payments/cancel', gatewayReturnLimiter);

// ✅ Parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// 🔒 Rider KYC documents (license PDF + applicant photo) are PII and must NEVER be served
// from the public static mount. They live in private-uploads/riders and are streamed only via
// the admin-authenticated GET /api/rider-applications/:id/documents/:type route. This guard
// (placed before the static mount) blocks the legacy public path so any file that ever lands
// under uploads/riders stays private.
app.use('/uploads/riders', (_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: 'Not found' });
});

// ✅ Serve locally-uploaded PUBLIC files (food/hero/about images — dev fallback before Cloudinary)
app.use(
  '/uploads',
  express.static(path.join(process.cwd(), 'uploads'), {
    setHeaders: (res) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Access-Control-Allow-Origin', '*');
    },
  })
);

// ✅ Security: NoSQL Injection Prevention
app.use(mongoSanitize());

// ✅ Security: Auth, Registration & Password Reset Rate Limiting
// Placed after body parsing + mongoSanitize so account/phone limiters can key on normalized identifiers.
const normalizeLimiterIdentifier = (req: Request): string => {
  const rawPhone = req.body?.phone || req.body?.mobile;
  if (typeof rawPhone === 'string' && rawPhone.trim()) {
    const digits = rawPhone.replace(/\D/g, '');
    if (/^01[3-9]\d{8}$/.test(digits)) return `phone:+88${digits}`;
    if (/^8801[3-9]\d{8}$/.test(digits)) return `phone:+${digits}`;
    return `phone:${digits || rawPhone.trim()}`;
  }
  const rawEmail = req.body?.email;
  if (typeof rawEmail === 'string' && rawEmail.trim()) {
    return `email:${rawEmail.trim().toLowerCase()}`;
  }
  return `ip:${ipKeyGenerator(req.ip ?? '')}`;
};

const loginIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { success: false, message: 'Too many login attempts. Please try again after 15 minutes.' },
});

const loginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: normalizeLimiterIdentifier,
  message: { success: false, message: 'Too many failed login attempts for this account. Please try again after 15 minutes.' },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  message: { success: false, message: 'Too many registration attempts from this IP. Please try again later.' },
});

const otpRequestIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  message: { success: false, message: 'Too many password reset requests. Please try again after 15 minutes.' },
});

const otpRequestPhoneLimiter = rateLimit({
  windowMs: 2 * 60 * 1000,
  max: 1,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  keyGenerator: normalizeLimiterIdentifier,
  message: { success: false, message: 'Please wait 2 minutes before requesting another OTP.' },
});

const otpResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  message: { success: false, message: 'Too many password reset attempts. Please try again after 15 minutes.' },
});

app.use('/api/auth/login', loginIpLimiter, loginAccountLimiter);
app.use('/api/auth/register', registerLimiter);
app.use('/api/riders/register', registerLimiter);
app.use('/api/auth/forgot-password/request-otp', otpRequestIpLimiter, otpRequestPhoneLimiter);
app.use('/api/auth/forgot-password/reset', otpResetLimiter);

// ─── Application Routes ─────────────────────────────────────
app.use('/api/auth', AuthRoutes);
app.use('/api/users/me/favorites', FavoritesRoutes); // ⚠️ /api/users এর আগে (route precedence)
app.use('/api/users', UserRoutes);
app.use('/api/foods', FoodRoutes);
app.use('/api/branches', BranchRoutes);
app.use('/api/brands', BrandRoutes);
app.use('/api/regions', RegionRoutes);
app.use('/api/coupons', CouponRoutes);
app.use('/api/orders', OrderRoutes);
app.use('/api/hero-slides', HeroRoutes);
app.use('/api/about', AboutRoutes);
app.use('/api/settings', SettingsRoutes);
app.use('/api/policies', PolicyRoutes);
app.use('/api/riders', RiderRoutes);
app.use('/api/rider-applications', RiderApplicationRoutes);
app.use('/api/analytics', AnalyticsRoutes);
app.use('/api/payments', PaymentRoutes);
app.use('/api/search', SearchRoutes);
app.use('/api/images', ImageRoutes);
app.use('/api/reviews', ReviewRoutes);
app.use('/api/feedbacks', FeedbackRoutes);
app.use('/api/addons', AddonRoutes);
app.use('/api/categories', CategoryRoutes);
app.use('/api/notifications', NotificationRoutes);
app.use('/api/marketing', MarketingRoutes);

// Root SEO discovery routes (convenient when API sits on primary domain)
app.get('/sitemap.xml', MarketingController.getSitemapXml);
app.get('/robots.txt', MarketingController.getRobotsTxt);

// 📚 Interactive Swagger / OpenAPI Documentation
app.use('/api-docs', SwaggerRoutes);
app.use('/api/api-docs', SwaggerRoutes);

// Health check
app.get('/', (req: Request, res: Response) => {
  res.status(200).json({ success: true, message: 'Barcode Restaurant Server is running! 🍽️🚀' });
});
app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({ success: true, status: 'ok' });
});

// Global error handler
app.use(globalErrorHandler);

export default app;

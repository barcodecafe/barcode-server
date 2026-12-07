import express from 'express';
import { MarketingController } from './marketing.controller';
import { authMiddleware, authorize } from '../../middlewares/auth';

const router = express.Router();
const adminOnly = [authMiddleware, authorize('admin')];

// Public discovery & ad catalog feeds
router.get('/sitemap.xml', MarketingController.getSitemapXml);
router.get('/robots.txt', MarketingController.getRobotsTxt);
router.get('/feed.xml', MarketingController.getCatalogFeedXml);
router.get('/feed.json', MarketingController.getCatalogFeedJson);

// Admin-only marketing intelligence & campaign broadcast
router.get('/status', ...adminOnly, MarketingController.getMarketingStatus);
router.get('/attribution', ...adminOnly, MarketingController.getAttributionReport);
router.get('/abandoned-checkouts', ...adminOnly, MarketingController.getAbandonedCheckouts);
router.post('/broadcast', ...adminOnly, MarketingController.broadcastMarketing);

export const MarketingRoutes = router;

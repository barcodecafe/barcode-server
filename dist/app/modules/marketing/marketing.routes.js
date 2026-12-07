"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MarketingRoutes = void 0;
const express_1 = __importDefault(require("express"));
const marketing_controller_1 = require("./marketing.controller");
const auth_1 = require("../../middlewares/auth");
const router = express_1.default.Router();
const adminOnly = [auth_1.authMiddleware, (0, auth_1.authorize)('admin')];
// Public discovery & ad catalog feeds
router.get('/sitemap.xml', marketing_controller_1.MarketingController.getSitemapXml);
router.get('/robots.txt', marketing_controller_1.MarketingController.getRobotsTxt);
router.get('/feed.xml', marketing_controller_1.MarketingController.getCatalogFeedXml);
router.get('/feed.json', marketing_controller_1.MarketingController.getCatalogFeedJson);
// Admin-only marketing intelligence & campaign broadcast
router.get('/status', ...adminOnly, marketing_controller_1.MarketingController.getMarketingStatus);
router.get('/attribution', ...adminOnly, marketing_controller_1.MarketingController.getAttributionReport);
router.get('/abandoned-checkouts', ...adminOnly, marketing_controller_1.MarketingController.getAbandonedCheckouts);
router.post('/broadcast', ...adminOnly, marketing_controller_1.MarketingController.broadcastMarketing);
exports.MarketingRoutes = router;

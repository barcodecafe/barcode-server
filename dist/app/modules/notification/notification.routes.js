"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationRoutes = void 0;
const express_1 = __importDefault(require("express"));
const notification_controller_1 = require("./notification.controller");
const auth_1 = require("../../middlewares/auth");
const router = express_1.default.Router();
const staffOrRider = [auth_1.authMiddleware, (0, auth_1.authorize)('admin', 'rider')];
router.get('/vapid-public-key', notification_controller_1.NotificationController.getVapidPublicKey);
router.post('/subscribe', ...staffOrRider, notification_controller_1.NotificationController.subscribe);
router.post('/unsubscribe', auth_1.authMiddleware, notification_controller_1.NotificationController.unsubscribe);
router.post('/send-test-push', ...staffOrRider, notification_controller_1.NotificationController.sendTestPush);
exports.NotificationRoutes = router;

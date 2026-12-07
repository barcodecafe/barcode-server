import express from 'express';
import { NotificationController } from './notification.controller';
import { authMiddleware, authorize } from '../../middlewares/auth';

const router = express.Router();
const staffOrRider = [authMiddleware, authorize('admin', 'rider')];

router.get('/vapid-public-key', NotificationController.getVapidPublicKey);
router.post('/subscribe', ...staffOrRider, NotificationController.subscribe);
router.post('/unsubscribe', authMiddleware, NotificationController.unsubscribe);
router.post('/send-test-push', ...staffOrRider, NotificationController.sendTestPush);

export const NotificationRoutes = router;

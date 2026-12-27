"use strict";
// src/tests/order.resolution.test.ts
// Automated Tests: Rejected Order Super Admin Override, Manual Refund Guards, RBAC & Validations
Object.defineProperty(exports, "__esModule", { value: true });
exports.runOrderResolutionTests = void 0;
const testRunner_1 = require("./testRunner");
const auth_1 = require("../app/middlewares/auth");
const order_model_1 = require("../app/modules/order/order.model");
const order_interface_1 = require("../app/modules/order/order.interface");
const order_service_1 = require("../app/modules/order/order.service");
const order_validation_1 = require("../app/modules/order/order.validation");
const runAuthorizeSuperAdmin = (role) => {
    let nextCalled = false;
    let statusCode = 200;
    let body = null;
    const req = role === undefined ? {} : { user: { _id: 'u1', role } };
    const res = {
        status(code) {
            statusCode = code;
            return this;
        },
        json(payload) {
            body = payload;
            return this;
        },
    };
    (0, auth_1.authorizeSuperAdmin)(req, res, () => {
        nextCalled = true;
    });
    return { nextCalled, statusCode, body };
};
const runOrderResolutionTests = () => {
    (0, testRunner_1.describe)('Rejected Order Override & Manual Refund Controls', () => {
        (0, testRunner_1.it)('enforces strict Super Admin only RBAC on authorizeSuperAdmin middleware', () => {
            (0, testRunner_1.expect)(runAuthorizeSuperAdmin('super_admin').nextCalled).toBe(true);
            (0, testRunner_1.expect)(runAuthorizeSuperAdmin('superadmin').nextCalled).toBe(true);
            for (const blockedRole of ['admin', 'manager', 'restaurant_manager', 'rider', 'user', '']) {
                const res = runAuthorizeSuperAdmin(blockedRole);
                (0, testRunner_1.expect)(res.nextCalled).toBe(false);
                (0, testRunner_1.expect)(res.statusCode).toBe(403);
            }
            const missingUser = runAuthorizeSuperAdmin(undefined);
            (0, testRunner_1.expect)(missingUser.nextCalled).toBe(false);
            (0, testRunner_1.expect)(missingUser.statusCode).toBe(403);
        });
        (0, testRunner_1.it)('allows reopening Rejected Paid online or COD orders to Delivered or Accepted', () => {
            let err1 = null;
            try {
                (0, order_service_1.assertCanReopenOrder)({ status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' }, 'Delivered');
                (0, order_service_1.assertCanReopenOrder)({ status: 'REJECTED', paymentMethod: 'cod', paymentStatus: 'Pending' }, 'Accepted');
            }
            catch (e) {
                err1 = e;
            }
            (0, testRunner_1.expect)(err1).toBe(null);
        });
        (0, testRunner_1.it)('blocks reopening non-Rejected, already Refunded, or unpaid online orders', () => {
            const cases = [
                { order: { status: 'Delivered', paymentMethod: 'cod', paymentStatus: 'Paid' }, target: 'Delivered' },
                { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Refunded' }, target: 'Delivered' },
                { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Pending' }, target: 'Delivered' },
                { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Failed' }, target: 'Accepted' },
                { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' }, target: 'Placed' },
            ];
            for (const c of cases) {
                let caught = null;
                try {
                    (0, order_service_1.assertCanReopenOrder)(c.order, c.target);
                }
                catch (e) {
                    caught = e;
                }
                (0, testRunner_1.expect)(caught).toBeDefined();
                (0, testRunner_1.expect)(caught.status).toBe(400);
            }
        });
        (0, testRunner_1.it)('allows marking Rejected Paid online orders as Refunded and blocks invalid cases', () => {
            let validErr = null;
            try {
                (0, order_service_1.assertCanMarkOrderRefunded)({ status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' });
            }
            catch (e) {
                validErr = e;
            }
            (0, testRunner_1.expect)(validErr).toBe(null);
            const invalidCases = [
                { status: 'Rejected', paymentMethod: 'cod', paymentStatus: 'Pending' },
                { status: 'Placed', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' },
                { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Refunded' },
                { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Pending' },
                { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Failed' },
            ];
            for (const ord of invalidCases) {
                let caught = null;
                try {
                    (0, order_service_1.assertCanMarkOrderRefunded)(ord);
                }
                catch (e) {
                    caught = e;
                }
                (0, testRunner_1.expect)(caught).toBeDefined();
                (0, testRunner_1.expect)(caught.status).toBe(400);
            }
        });
        (0, testRunner_1.it)('validates reopen, mark-refunded, and rejectionReason Zod schemas cleanly', () => {
            (0, testRunner_1.expect)(order_validation_1.reopenOrderValidationSchema.safeParse({ body: { targetStatus: 'Delivered', reason: 'abc' } }).success).toBe(false);
            (0, testRunner_1.expect)(order_validation_1.reopenOrderValidationSchema.safeParse({ body: { targetStatus: 'Preparing', reason: 'Valid override note' } }).success).toBe(false);
            (0, testRunner_1.expect)(order_validation_1.reopenOrderValidationSchema.safeParse({ body: { targetStatus: 'Delivered', reason: 'Food delivered manually by branch' } }).success).toBe(true);
            (0, testRunner_1.expect)(order_validation_1.markOrderRefundedValidationSchema.safeParse({ body: { refundReference: 'a' } }).success).toBe(false);
            (0, testRunner_1.expect)(order_validation_1.markOrderRefundedValidationSchema.safeParse({ body: { refundReference: 'SSLC-REF-9912', refundNote: 'Refunded via merchant panel' } }).success).toBe(true);
            (0, testRunner_1.expect)(order_validation_1.updateStatusValidationSchema.safeParse({ body: { status: 'Rejected', rejectionReason: 'Item out of stock' } }).success).toBe(true);
        });
        (0, testRunner_1.it)('accepts Cancelled status in Order schema and excludes it from live statuses and legacy sync', () => {
            (0, testRunner_1.expect)(order_interface_1.ORDER_STATUSES.includes('Cancelled')).toBe(true);
            (0, testRunner_1.expect)(order_interface_1.NON_LIVE_STATUSES.includes('Awaiting Payment')).toBe(true);
            (0, testRunner_1.expect)(order_interface_1.NON_LIVE_STATUSES.includes('Cancelled')).toBe(true);
            const cancelledDoc = new order_model_1.Order({
                user: { id: 'u1', name: 'Test User' },
                items: [{ id: 1, name: 'Burger', price: 250, quantity: 1 }],
                subtotal: 250,
                deliveryCharge: 60,
                total: 310,
                status: 'Cancelled',
                paymentMethod: 'sslcommerz',
                paymentStatus: 'Cancelled',
            });
            const validationErr = cancelledDoc.validateSync();
            (0, testRunner_1.expect)(validationErr).toBe(undefined);
            (0, testRunner_1.expect)(order_interface_1.LEGACY_PAID_SYNC_FILTER.paymentStatus).toBe('Pending');
            const orClauses = order_interface_1.LEGACY_PAID_SYNC_FILTER.$or;
            (0, testRunner_1.expect)(orClauses.some((c) => 'transactionId' in c)).toBe(false);
        });
    });
};
exports.runOrderResolutionTests = runOrderResolutionTests;

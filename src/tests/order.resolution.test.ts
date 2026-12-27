// src/tests/order.resolution.test.ts
// Automated Tests: Rejected Order Super Admin Override, Manual Refund Guards, RBAC & Validations

import { describe, it, expect } from './testRunner';
import { authorizeSuperAdmin } from '../app/middlewares/auth';
import { Order } from '../app/modules/order/order.model';
import {
  ORDER_STATUSES,
  NON_LIVE_STATUSES,
  LEGACY_PAID_SYNC_FILTER,
} from '../app/modules/order/order.interface';
import {
  assertCanReopenOrder,
  assertCanMarkOrderRefunded,
} from '../app/modules/order/order.service';
import {
  reopenOrderValidationSchema,
  markOrderRefundedValidationSchema,
  updateStatusValidationSchema,
} from '../app/modules/order/order.validation';

const runAuthorizeSuperAdmin = (role?: string) => {
  let nextCalled = false;
  let statusCode = 200;
  let body: any = null;

  const req: any = role === undefined ? {} : { user: { _id: 'u1', role } };
  const res: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      body = payload;
      return this;
    },
  };

  authorizeSuperAdmin(req, res, () => {
    nextCalled = true;
  });

  return { nextCalled, statusCode, body };
};

export const runOrderResolutionTests = () => {
  describe('Rejected Order Override & Manual Refund Controls', () => {
    it('enforces strict Super Admin only RBAC on authorizeSuperAdmin middleware', () => {
      expect(runAuthorizeSuperAdmin('super_admin').nextCalled).toBe(true);
      expect(runAuthorizeSuperAdmin('superadmin').nextCalled).toBe(true);

      for (const blockedRole of ['admin', 'manager', 'restaurant_manager', 'rider', 'user', '']) {
        const res = runAuthorizeSuperAdmin(blockedRole);
        expect(res.nextCalled).toBe(false);
        expect(res.statusCode).toBe(403);
      }

      const missingUser = runAuthorizeSuperAdmin(undefined);
      expect(missingUser.nextCalled).toBe(false);
      expect(missingUser.statusCode).toBe(403);
    });

    it('allows reopening Rejected Paid online or COD orders to Delivered or Accepted', () => {
      let err1: any = null;
      try {
        assertCanReopenOrder({ status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' }, 'Delivered');
        assertCanReopenOrder({ status: 'REJECTED', paymentMethod: 'cod', paymentStatus: 'Pending' }, 'Accepted');
      } catch (e) {
        err1 = e;
      }
      expect(err1).toBe(null);
    });

    it('blocks reopening non-Rejected, already Refunded, or unpaid online orders', () => {
      const cases = [
        { order: { status: 'Delivered', paymentMethod: 'cod', paymentStatus: 'Paid' }, target: 'Delivered' },
        { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Refunded' }, target: 'Delivered' },
        { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Pending' }, target: 'Delivered' },
        { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Failed' }, target: 'Accepted' },
        { order: { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' }, target: 'Placed' },
      ];

      for (const c of cases) {
        let caught: any = null;
        try {
          assertCanReopenOrder(c.order, c.target);
        } catch (e) {
          caught = e;
        }
        expect(caught).toBeDefined();
        expect(caught.status).toBe(400);
      }
    });

    it('allows marking Rejected Paid online orders as Refunded and blocks invalid cases', () => {
      let validErr: any = null;
      try {
        assertCanMarkOrderRefunded({ status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' });
      } catch (e) {
        validErr = e;
      }
      expect(validErr).toBe(null);

      const invalidCases = [
        { status: 'Rejected', paymentMethod: 'cod', paymentStatus: 'Pending' },
        { status: 'Placed', paymentMethod: 'sslcommerz', paymentStatus: 'Paid' },
        { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Refunded' },
        { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Pending' },
        { status: 'Rejected', paymentMethod: 'sslcommerz', paymentStatus: 'Failed' },
      ];

      for (const ord of invalidCases) {
        let caught: any = null;
        try {
          assertCanMarkOrderRefunded(ord);
        } catch (e) {
          caught = e;
        }
        expect(caught).toBeDefined();
        expect(caught.status).toBe(400);
      }
    });

    it('validates reopen, mark-refunded, and rejectionReason Zod schemas cleanly', () => {
      expect(reopenOrderValidationSchema.safeParse({ body: { targetStatus: 'Delivered', reason: 'abc' } }).success).toBe(false);
      expect(reopenOrderValidationSchema.safeParse({ body: { targetStatus: 'Preparing', reason: 'Valid override note' } }).success).toBe(false);
      expect(reopenOrderValidationSchema.safeParse({ body: { targetStatus: 'Delivered', reason: 'Food delivered manually by branch' } }).success).toBe(true);

      expect(markOrderRefundedValidationSchema.safeParse({ body: { refundReference: 'a' } }).success).toBe(false);
      expect(markOrderRefundedValidationSchema.safeParse({ body: { refundReference: 'SSLC-REF-9912', refundNote: 'Refunded via merchant panel' } }).success).toBe(true);

      expect(updateStatusValidationSchema.safeParse({ body: { status: 'Rejected', rejectionReason: 'Item out of stock' } }).success).toBe(true);
    });

    it('accepts Cancelled status in Order schema and excludes it from live statuses and legacy sync', () => {
      expect(ORDER_STATUSES.includes('Cancelled')).toBe(true);
      expect(NON_LIVE_STATUSES.includes('Awaiting Payment')).toBe(true);
      expect(NON_LIVE_STATUSES.includes('Cancelled')).toBe(true);

      const cancelledDoc = new Order({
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
      expect(validationErr).toBe(undefined);

      expect(LEGACY_PAID_SYNC_FILTER.paymentStatus).toBe('Pending');
      const orClauses = LEGACY_PAID_SYNC_FILTER.$or;
      expect(orClauses.some((c: any) => 'transactionId' in c)).toBe(false);
    });
  });
};

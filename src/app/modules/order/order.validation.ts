import { z } from 'zod';
import { marketingAttributionZodSchema } from '../marketing/marketing.attribution';

export const PaymentMethodEnum = z.enum([
  'cod',
  'sslcommerz',
  'COD',
  'SSLCOMMERZ',
  'BKASH',
  'NAGAD',
  'CARD',
]);

// 🎯 FIX: 'Ready to Pick' সহ সমস্ত প্রয়োজনীয় ফরম্যাট এখানে যুক্ত করা হলো
export const OrderStatusEnum = z.enum([
  'PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REJECTED', 'ACCEPTED', 'CONFIRMED', 'PREPARING', 'READY TO PICK', 'OUT FOR DELIVERY',
  'pending', 'processing', 'shipped', 'delivered', 'cancelled', 'rejected', 'accepted', 'confirmed', 'preparing', 'ready to pick', 'out for delivery',
  'Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled', 'Rejected', 'Accepted', 'Confirmed', 'Preparing', 'Ready to Pick', 'Out for Delivery',
  'Awaiting Payment', 'awaiting payment', 'AWAITING PAYMENT', 'Placed', 'placed', 'PLACED'
]);

export const createOrderValidationSchema = z.object({
  body: z.object({
    items: z
      .array(
        z.object({
          id: z.coerce.number({ invalid_type_error: 'Item ID must be a number' }),
          quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(500, 'Quantity cannot exceed 500'),
          selectedSize: z.string().nullable().optional(),
          selectedAddons: z
            .array(
              z.object({
                name: z.string().trim().min(1, 'Addon name is required'),
                price: z.coerce.number().min(0, 'Addon price cannot be negative').optional(),
              })
            )
            .optional(),
          // 🎯 অফার ও অরিজিনাল প্রাইস ফিল্ডগুলো ভ্যালিডেশনে অপশনাল হিসেবে যুক্ত করা হলো
          offerType: z.string().nullable().optional(),
          originalPrice: z.coerce.number().optional(),
          price: z.coerce.number().optional(),     // 🎯 ভ্যালিডেশনে প্রাইস পাস করার জন্য
          branchId: z.coerce.number().optional(),  // 🎯 ব্রাঞ্চ আইডি পাস করার জন্য
        })
      )
      .min(1, 'Order must contain at least one item'),

    regionId: z.coerce.number().refine((n) => n > 0, 'Please select your delivery region'),
    branchId: z.coerce.number().optional(),
    couponCode: z.string().trim().optional(),
    pointsToRedeem: z.coerce.number().int().min(0).optional(),

    deliveryArea: z.string().optional(),
    deliveryAddress: z.string().min(1, 'Delivery address is required').optional(),

    deliveryPhone: z
      .string()
      .regex(/^(?:\+?880|0)1[3-9]\d{8}$/, 'Please provide a valid Bangladeshi phone number')
      .optional(),

    paymentMethod: PaymentMethodEnum.optional(),
    orderType: z.enum(['delivery', 'pickup']).optional(),
    expectedPickupTime: z.string().optional(),
    pickupBranchId: z.union([z.number(), z.string()]).nullable().optional(),
    pickupBranchName: z.string().optional(),
    attribution: marketingAttributionZodSchema,
    marketingEventId: z.string().max(120).optional(),
  }),
});

export const updateStatusValidationSchema = z.object({
  body: z.object({
    status: OrderStatusEnum,
    riderAcceptStatus: z.string().optional(),
    rejectionReason: z.string().trim().max(500).optional(),
  }),
});

export const reopenOrderValidationSchema = z.object({
  body: z.object({
    targetStatus: z.enum(['Accepted', 'Delivered']).default('Delivered'),
    reason: z
      .string()
      .trim()
      .min(5, 'Please provide a clear reason (minimum 5 characters)')
      .max(500, 'Reason cannot exceed 500 characters'),
  }),
});

export const markOrderRefundedValidationSchema = z.object({
  body: z.object({
    refundReference: z
      .string()
      .trim()
      .min(2, 'Refund reference or Transaction ID is required')
      .max(150, 'Refund reference cannot exceed 150 characters'),
    refundNote: z.string().trim().max(500).optional(),
  }),
});

export const addMessageValidationSchema = z.object({
  body: z.object({
    text: z.string().min(1, 'Message text is required'),
    senderName: z.string().optional(),
  }),
});

// Infer Types for use in Controllers / Services
export type CreateOrderInput = z.infer<typeof createOrderValidationSchema>['body'];
export type UpdateStatusInput = z.infer<typeof updateStatusValidationSchema>['body'];
export type ReopenOrderInput = z.infer<typeof reopenOrderValidationSchema>['body'];
export type MarkOrderRefundedInput = z.infer<typeof markOrderRefundedValidationSchema>['body'];
export type AddMessageInput = z.infer<typeof addMessageValidationSchema>['body'];

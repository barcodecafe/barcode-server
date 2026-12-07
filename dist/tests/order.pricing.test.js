"use strict";
// src/tests/order.pricing.test.ts
// Automated Tests: Order Pricing, Addons Math, BOGO, Subtotal, VAT, Delivery
Object.defineProperty(exports, "__esModule", { value: true });
exports.runOrderPricingTests = void 0;
const testRunner_1 = require("./testRunner");
const delivery_config_1 = require("../app/modules/order/delivery.config");
const order_service_1 = require("../app/modules/order/order.service");
const order_validation_1 = require("../app/modules/order/order.validation");
const runOrderPricingTests = () => {
    (0, testRunner_1.describe)('Order Pricing & Mathematical Engine', () => {
        (0, testRunner_1.it)('calculates addon total and merges into effective unit price', () => {
            const baseFoodPrice = 350;
            const selectedAddons = [
                { name: 'Extra Cheese', price: 50 },
                { name: 'Special Sauce', price: 30 },
            ];
            const addonsTotal = selectedAddons.reduce((sum, a) => sum + (Number(a === null || a === void 0 ? void 0 : a.price) || 0), 0);
            const effectiveUnitPrice = baseFoodPrice + addonsTotal;
            (0, testRunner_1.expect)(addonsTotal).toBe(80);
            (0, testRunner_1.expect)(effectiveUnitPrice).toBe(430);
        });
        (0, testRunner_1.it)('calculates Buy 1 Get 1 Free (B1G1) quantity pricing correctly', () => {
            const unitPrice = 250;
            const qty = 4; // 4 items ordered under B1G1 -> Customer pays for 2 items
            const offerType = 'buy1get1';
            let paidQty = qty;
            if (offerType === 'buy1get1') {
                paidQty = Math.ceil(qty / 2);
            }
            const itemSubtotal = unitPrice * paidQty;
            (0, testRunner_1.expect)(paidQty).toBe(2);
            (0, testRunner_1.expect)(itemSubtotal).toBe(500);
        });
        (0, testRunner_1.it)('calculates Buy 2 Get 1 Free (B2G1) quantity pricing correctly', () => {
            const unitPrice = 300;
            const qty = 3; // 3 items ordered under B2G1 -> Customer pays for 2 items
            const offerType = 'buy2get1';
            let paidQty = qty;
            if (offerType === 'buy2get1') {
                paidQty = Math.ceil((qty * 2) / 3);
            }
            const itemSubtotal = unitPrice * paidQty;
            (0, testRunner_1.expect)(paidQty).toBe(2);
            (0, testRunner_1.expect)(itemSubtotal).toBe(600);
        });
        (0, testRunner_1.it)('computes grand total with discount, VAT, delivery fee, and loyalty points', () => {
            const subtotal = 1000;
            const couponDiscount = 100; // 10% coupon
            const discountedSubtotal = subtotal - couponDiscount; // 900
            const vatRate = 0.05; // 5% VAT
            const vat = discountedSubtotal * vatRate; // 45
            const deliveryFee = 60;
            const pointsRedeemed = 50; // 50 points = 50 BDT
            const grandTotal = Math.max(0, discountedSubtotal + vat + deliveryFee - pointsRedeemed);
            (0, testRunner_1.expect)(discountedSubtotal).toBe(900);
            (0, testRunner_1.expect)(vat).toBe(45);
            (0, testRunner_1.expect)(grandTotal).toBe(955);
        });
        (0, testRunner_1.it)('blocks home delivery for regions with no deliveryZones and allows configured areas', () => {
            let emptyErr = null;
            try {
                (0, delivery_config_1.assertDeliverableRegion)({ id: 1, name: "Cox's Bazar", deliveryZones: [] }, 'Kolatoli');
            }
            catch (err) {
                emptyErr = err;
            }
            (0, testRunner_1.expect)(emptyErr).toBeDefined();
            (0, testRunner_1.expect)(emptyErr.status).toBe(400);
            let mismatchErr = null;
            try {
                (0, delivery_config_1.assertDeliverableRegion)({ id: 3, name: 'Chattogram', deliveryZones: [{ name: 'GEC', charge: 60 }] }, 'Banani');
            }
            catch (err) {
                mismatchErr = err;
            }
            (0, testRunner_1.expect)(mismatchErr).toBeDefined();
            (0, testRunner_1.expect)(mismatchErr.status).toBe(400);
            let validErr = null;
            try {
                (0, delivery_config_1.assertDeliverableRegion)({ id: 3, name: 'Chattogram', deliveryZones: [{ name: 'GEC', charge: 60 }] }, 'gec');
            }
            catch (err) {
                validErr = err;
            }
            (0, testRunner_1.expect)(validErr).toBeNull();
        });
        (0, testRunner_1.it)('ignores tampered client addon prices and rejects forged or negative addons', () => {
            const foodAddons = [
                { name: 'Extra Cheese', price: 80, group: 'Cheese' },
                { name: 'Roasted Onion', price: 60, group: 'Extras' },
            ];
            // Attacker sends price: -490 and price: 0; server must resolve 80 + 60 = 140
            const resolved = (0, order_service_1.resolveVerifiedAddons)('Signature Burger', foodAddons, [
                { name: 'extra cheese', price: -490 },
                { name: 'Extra Cheese', price: 0 }, // duplicate should be ignored
                { name: 'Roasted Onion', price: 0 },
            ]);
            (0, testRunner_1.expect)(resolved.addons.length).toBe(2);
            (0, testRunner_1.expect)(resolved.addonsTotal).toBe(140);
            (0, testRunner_1.expect)(resolved.addons[0].price).toBe(80);
            (0, testRunner_1.expect)(resolved.addons[1].price).toBe(60);
            // Unknown / forged addon must fail with 400
            let unknownErr = null;
            try {
                (0, order_service_1.resolveVerifiedAddons)('Signature Burger', foodAddons, [{ name: 'Fake Discount', price: -500 }]);
            }
            catch (err) {
                unknownErr = err;
            }
            (0, testRunner_1.expect)(unknownErr).toBeDefined();
            (0, testRunner_1.expect)(unknownErr.status).toBe(400);
            // Schema must reject negative addon price
            const badSchema = order_validation_1.createOrderValidationSchema.safeParse({
                body: {
                    items: [{ id: 1, quantity: 1, selectedAddons: [{ name: 'Extra Cheese', price: -10 }] }],
                    regionId: 1,
                },
            });
            (0, testRunner_1.expect)(badSchema.success).toBe(false);
        });
    });
};
exports.runOrderPricingTests = runOrderPricingTests;

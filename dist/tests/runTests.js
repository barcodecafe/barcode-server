"use strict";
// src/tests/runTests.ts
// Main Test Suite Runner Entry Point
Object.defineProperty(exports, "__esModule", { value: true });
process.env.DATABASE_URL = process.env.DATABASE_URL || 'mongodb://localhost:27017/test_db';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test_jwt_access_secret_1234567890';
const testRunner_1 = require("./testRunner");
const order_pricing_test_1 = require("./order.pricing.test");
const order_resolution_test_1 = require("./order.resolution.test");
const coupon_rollback_test_1 = require("./coupon.rollback.test");
const auth_security_test_1 = require("./auth.security.test");
const marketing_test_1 = require("./marketing.test");
console.log('\n======================================================');
console.log('🧪 BARCODE CAFE SERVER — AUTOMATED INTEGRATION TEST SUITE');
console.log('======================================================');
const startTime = Date.now();
try {
    (0, order_pricing_test_1.runOrderPricingTests)();
    (0, order_resolution_test_1.runOrderResolutionTests)();
    (0, coupon_rollback_test_1.runCouponRollbackTests)();
    (0, auth_security_test_1.runAuthSecurityTests)();
    (0, marketing_test_1.runMarketingTests)();
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    const { total, passed, failed } = testRunner_1.runner.getSummary();
    console.log('\n======================================================');
    console.log(`📊 TEST RESULTS: ${passed}/${total} PASSED (${duration}s)`);
    if (failed > 0) {
        console.log(`❌ \x1b[31m${failed} TEST(S) FAILED\x1b[0m`);
        process.exit(1);
    }
    else {
        console.log(`✅ \x1b[32mALL TEST SUITES PASSED CLEANLY!\x1b[0m`);
        console.log('======================================================\n');
        process.exit(0);
    }
}
catch (error) {
    console.error('\n❌ Unhandled error during test execution:', error);
    process.exit(1);
}

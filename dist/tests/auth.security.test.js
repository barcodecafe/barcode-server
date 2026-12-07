"use strict";
// src/tests/auth.security.test.ts
// Automated Tests: RBAC Roles, Phone Normalization, Validation Schemas & Security Helpers
Object.defineProperty(exports, "__esModule", { value: true });
exports.runAuthSecurityTests = void 0;
const testRunner_1 = require("./testRunner");
const auth_1 = require("../app/middlewares/auth");
const auth_validation_1 = require("../app/modules/auth/auth.validation");
const auth_service_1 = require("../app/modules/auth/auth.service");
const runAuthSecurityTests = () => {
    (0, testRunner_1.describe)('Authentication, RBAC & Security Layer', () => {
        (0, testRunner_1.it)('verifies all valid admin roles match isAdminRole helper', () => {
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('admin')).toBe(true);
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('super_admin')).toBe(true);
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('superadmin')).toBe(true);
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('ADMIN')).toBe(true);
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('SUPER_ADMIN')).toBe(true);
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('rider')).toBe(false);
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('user')).toBe(false);
            (0, testRunner_1.expect)((0, auth_1.isAdminRole)('')).toBe(false);
        });
        (0, testRunner_1.it)('canonicalizes Bangladesh phone numbers accurately', () => {
            const normalizeBdPhone = (raw) => {
                const digits = String(raw || '').replace(/\D/g, '');
                if (/^01[3-9]\d{8}$/.test(digits))
                    return `+88${digits}`;
                if (/^8801[3-9]\d{8}$/.test(digits))
                    return `+${digits}`;
                return String(raw || '').trim();
            };
            (0, testRunner_1.expect)(normalizeBdPhone('01712345678')).toBe('+8801712345678');
            (0, testRunner_1.expect)(normalizeBdPhone('8801712345678')).toBe('+8801712345678');
            (0, testRunner_1.expect)(normalizeBdPhone('+8801712345678')).toBe('+8801712345678');
            (0, testRunner_1.expect)(normalizeBdPhone('01812-345678')).toBe('+8801812345678');
        });
        (0, testRunner_1.it)('safely escapes special characters for regex search queries', () => {
            const sanitizeRegex = (query) => {
                return query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            };
            const dangerousInput = 'Burger (Special) [New] + Cheese?';
            const escaped = sanitizeRegex(dangerousInput);
            (0, testRunner_1.expect)(escaped).toBe('Burger \\(Special\\) \\[New\\] \\+ Cheese\\?');
        });
        (0, testRunner_1.it)('enforces strong passwords and strips role on signup validation', () => {
            const weakResult = auth_validation_1.registerValidationSchema.safeParse({
                body: { name: 'Test', phone: '01712345678', password: 'password' },
            });
            (0, testRunner_1.expect)(weakResult.success).toBe(false);
            const validResult = auth_validation_1.registerValidationSchema.safeParse({
                body: {
                    name: 'Test User',
                    phone: '01712345678',
                    password: 'Password123',
                    role: 'super_admin',
                },
            });
            (0, testRunner_1.expect)(validResult.success).toBe(true);
            if (validResult.success) {
                (0, testRunner_1.expect)('role' in validResult.data.body).toBe(false);
            }
        });
        (0, testRunner_1.it)('enforces 6-digit numeric OTP and strong password on password reset', () => {
            const badOtp = auth_validation_1.resetPasswordOtpValidationSchema.safeParse({
                body: { phone: '01712345678', otp: '12ab56', newPassword: 'Password123' },
            });
            (0, testRunner_1.expect)(badOtp.success).toBe(false);
            const weakPass = auth_validation_1.resetPasswordOtpValidationSchema.safeParse({
                body: { phone: '01712345678', otp: '123456', newPassword: 'weak' },
            });
            (0, testRunner_1.expect)(weakPass.success).toBe(false);
            const validReset = auth_validation_1.resetPasswordOtpValidationSchema.safeParse({
                body: { phone: '01712345678', otp: '123456', newPassword: 'Password123' },
            });
            (0, testRunner_1.expect)(validReset.success).toBe(true);
        });
        (0, testRunner_1.it)('validates profile update payloads cleanly', () => {
            const badEmail = auth_validation_1.updateMeValidationSchema.safeParse({
                body: { email: 'not-an-email' },
            });
            (0, testRunner_1.expect)(badEmail.success).toBe(false);
            const validProfile = auth_validation_1.updateMeValidationSchema.safeParse({
                body: { name: 'Alice', email: 'alice@example.com', currentPassword: 'Password123' },
            });
            (0, testRunner_1.expect)(validProfile.success).toBe(true);
        });
        (0, testRunner_1.it)('generates all equivalent BD phone variants for OTP and login lookups', () => {
            const variants = (0, auth_service_1.getBdPhoneVariants)('01712345678');
            (0, testRunner_1.expect)(variants.includes('01712345678')).toBe(true);
            (0, testRunner_1.expect)(variants.includes('+8801712345678')).toBe(true);
            (0, testRunner_1.expect)(variants.includes('8801712345678')).toBe(true);
            const plusVariants = (0, auth_service_1.getBdPhoneVariants)('+8801712345678');
            (0, testRunner_1.expect)(plusVariants.includes('01712345678')).toBe(true);
            (0, testRunner_1.expect)(plusVariants.includes('8801712345678')).toBe(true);
        });
        (0, testRunner_1.it)('detects SMTP configuration status and fails gracefully with 503 when unconfigured', () => {
            const prevHost = process.env.SMTP_HOST;
            const prevUser = process.env.SMTP_USER;
            const prevPass = process.env.SMTP_PASS;
            try {
                process.env.SMTP_HOST = '';
                process.env.SMTP_USER = '';
                process.env.SMTP_PASS = '';
                (0, testRunner_1.expect)((0, auth_service_1.isSmtpConfigured)()).toBe(false);
                let caught = null;
                try {
                    (0, auth_service_1.assertSmtpConfigured)();
                }
                catch (err) {
                    caught = err;
                }
                (0, testRunner_1.expect)(caught !== null).toBe(true);
                (0, testRunner_1.expect)(caught.status).toBe(503);
                process.env.SMTP_USER = 'mailer@example.com';
                process.env.SMTP_PASS = 'app-password';
                (0, testRunner_1.expect)((0, auth_service_1.isSmtpConfigured)()).toBe(true);
                process.env.SMTP_USER = '';
                process.env.SMTP_PASS = '';
                process.env.SMTP_HOST = 'smtp.example.com';
                (0, testRunner_1.expect)((0, auth_service_1.isSmtpConfigured)()).toBe(true);
            }
            finally {
                if (prevHost === undefined)
                    delete process.env.SMTP_HOST;
                else
                    process.env.SMTP_HOST = prevHost;
                if (prevUser === undefined)
                    delete process.env.SMTP_USER;
                else
                    process.env.SMTP_USER = prevUser;
                if (prevPass === undefined)
                    delete process.env.SMTP_PASS;
                else
                    process.env.SMTP_PASS = prevPass;
            }
        });
    });
};
exports.runAuthSecurityTests = runAuthSecurityTests;

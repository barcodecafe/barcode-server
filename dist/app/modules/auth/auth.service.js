"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = exports.getBdPhoneVariants = exports.assertSmtpConfigured = exports.isSmtpConfigured = void 0;
/* eslint-disable @typescript-eslint/no-explicit-any */
// src/app/modules/auth/auth.service.ts
const crypto_1 = __importDefault(require("crypto"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const nodemailer_1 = __importDefault(require("nodemailer"));
const config_1 = __importDefault(require("../../config"));
const user_model_1 = require("../user/user.model");
const membership_1 = require("../../utils/membership");
const marketing_attribution_1 = require("../marketing/marketing.attribution");
/** Resolve active SMTP settings from env (or config defaults). */
const getSmtpSettings = () => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    const host = ((_b = (_a = process.env.SMTP_HOST) !== null && _a !== void 0 ? _a : config_1.default.smtp.host) !== null && _b !== void 0 ? _b : "").trim();
    const rawPort = Number((_c = process.env.SMTP_PORT) !== null && _c !== void 0 ? _c : config_1.default.smtp.port);
    const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 587;
    const secure = process.env.SMTP_SECURE !== undefined
        ? process.env.SMTP_SECURE === "true"
        : Boolean(config_1.default.smtp.secure) || port === 465;
    const user = ((_e = (_d = process.env.SMTP_USER) !== null && _d !== void 0 ? _d : config_1.default.smtp.user) !== null && _e !== void 0 ? _e : "").trim();
    const pass = (_g = (_f = process.env.SMTP_PASS) !== null && _f !== void 0 ? _f : config_1.default.smtp.pass) !== null && _g !== void 0 ? _g : "";
    const from = ((_j = (_h = process.env.SMTP_FROM) !== null && _h !== void 0 ? _h : config_1.default.smtp.from) !== null && _j !== void 0 ? _j : "").trim() || user || "barcode.bd@gmail.com";
    return { host, port, secure, user, pass, from };
};
/** Return true when enough SMTP configuration is present to attempt mail delivery. */
const isSmtpConfigured = () => {
    const { host, user, pass } = getSmtpSettings();
    return Boolean(host || (user && pass));
};
exports.isSmtpConfigured = isSmtpConfigured;
/** Fail fast with HTTP 503 when no SMTP transport is configured. */
const assertSmtpConfigured = () => {
    if (!(0, exports.isSmtpConfigured)()) {
        // eslint-disable-next-line no-console
        console.error("[Auth] Password reset OTP failed: SMTP credentials are not configured.");
        const err = new Error("Email OTP service is currently unavailable. Please contact Customer Support.");
        err.status = 503;
        throw err;
    }
};
exports.assertSmtpConfigured = assertSmtpConfigured;
/** Build a Nodemailer transporter with explicit timeouts so hung SMTP fails cleanly. */
const createMailTransporter = () => {
    const { host, port, secure, user, pass } = getSmtpSettings();
    const timeouts = {
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
    };
    if (host) {
        return nodemailer_1.default.createTransport(Object.assign(Object.assign({ host,
            port,
            secure }, (user && pass ? { auth: { user, pass } } : {})), timeouts));
    }
    return nodemailer_1.default.createTransport(Object.assign({ service: "gmail", auth: { user, pass } }, timeouts));
};
// Hash OTP with HMAC-SHA256 so plaintext OTPs are never persisted in MongoDB
const hashOtp = (otp) => crypto_1.default.createHmac("sha256", config_1.default.jwt.access_secret).update(String(otp).trim()).digest("hex");
// Constant-time comparison for fixed-length hex digests
const timingSafeOtpEqual = (storedHex, inputHex) => {
    const a = Buffer.from(storedHex, "utf8");
    const b = Buffer.from(inputHex, "utf8");
    if (a.length !== b.length)
        return false;
    return crypto_1.default.timingSafeEqual(a, b);
};
// Store BD numbers in one canonical shape (+8801XXXXXXXXX)
const normalizeBdPhone = (raw) => {
    const digits = String(raw || "").replace(/\D/g, "");
    if (/^01[3-9]\d{8}$/.test(digits))
        return `+88${digits}`;
    if (/^8801[3-9]\d{8}$/.test(digits))
        return `+${digits}`;
    return String(raw || "").trim();
};
/** Build all equivalent BD phone representations stored across legacy and current records. */
const getBdPhoneVariants = (raw) => {
    const trimmed = String(raw || "").trim();
    if (!trimmed)
        return [];
    const cleanDigits = trimmed.replace(/\D/g, "");
    const variants = new Set([trimmed, normalizeBdPhone(trimmed)]);
    if (cleanDigits) {
        variants.add(cleanDigits);
        if (cleanDigits.startsWith("880")) {
            variants.add(`0${cleanDigits.slice(3)}`);
            variants.add(`+${cleanDigits}`);
        }
        else if (cleanDigits.startsWith("0")) {
            variants.add(`+88${cleanDigits}`);
            variants.add(`88${cleanDigits}`);
        }
        else if (cleanDigits.startsWith("1") && cleanDigits.length === 10) {
            variants.add(`0${cleanDigits}`);
            variants.add(`+880${cleanDigits}`);
            variants.add(`880${cleanDigits}`);
        }
    }
    return Array.from(variants).filter(Boolean);
};
exports.getBdPhoneVariants = getBdPhoneVariants;
// Helper: access token জেনারেট
const generateToken = (payload) => {
    var _a;
    return jsonwebtoken_1.default.sign(Object.assign(Object.assign({}, payload), { tokenVersion: Number((_a = payload.tokenVersion) !== null && _a !== void 0 ? _a : 0) }), config_1.default.jwt.access_secret, {
        expiresIn: config_1.default.jwt.access_expires_in,
    });
};
// রেজিস্টার + অটো-লগইন → { user, token }
const registerUser = (payload) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d, _e, _f;
    const cleanEmail = ((_a = payload.email) === null || _a === void 0 ? void 0 : _a.trim()) ? payload.email.trim().toLowerCase() : undefined;
    const rawPhone = ((_b = payload.phone) === null || _b === void 0 ? void 0 : _b.trim()) || ((_c = payload.mobile) === null || _c === void 0 ? void 0 : _c.trim());
    const cleanPhone = rawPhone ? normalizeBdPhone(rawPhone) : undefined;
    // 🎯 ১. ফোন নম্বর ডুপ্লিকেট চেক
    if (cleanPhone) {
        const phoneExists = yield user_model_1.User.findOne({
            phone: cleanPhone,
            isDeleted: false,
        });
        if (phoneExists) {
            const err = new Error("An account with this phone number already exists.");
            err.status = 409;
            throw err;
        }
    }
    // 🎯 ২. ইমেইল ডুপ্লিকেট চেক
    if (cleanEmail) {
        const emailExists = yield user_model_1.User.findOne({ email: cleanEmail, isDeleted: false });
        if (emailExists) {
            const err = new Error("An account with this email already exists.");
            err.status = 409;
            throw err;
        }
    }
    // 🎯 ৩. নতুন ইউজার তৈরি
    const newUser = yield user_model_1.User.create({
        name: payload.name.trim(),
        email: cleanEmail,
        password: payload.password,
        role: "user",
        phone: cleanPhone,
        pickArea: ((_d = payload.pickArea) === null || _d === void 0 ? void 0 : _d.trim()) || "",
        address: ((_e = payload.address) === null || _e === void 0 ? void 0 : _e.trim()) || "",
        attribution: (0, marketing_attribution_1.sanitizeAttribution)(payload.attribution),
    });
    yield (0, membership_1.ensureMembership)(newUser);
    const token = generateToken({
        _id: String(newUser._id),
        role: newUser.role,
        email: newUser.email || "",
        tokenVersion: Number((_f = newUser.tokenVersion) !== null && _f !== void 0 ? _f : 0),
    });
    return { user: newUser, token };
});
// লগইন → { user, token }
const loginUser = (payload) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const { email, phone, mobile, password } = payload;
    const rawIdentifier = (phone || mobile || email || "").trim();
    if (!rawIdentifier || !password) {
        const err = new Error("Please provide a mobile number/email and password.");
        err.status = 400;
        throw err;
    }
    const normalizedEmail = rawIdentifier.toLowerCase();
    const phoneVariants = (0, exports.getBdPhoneVariants)(rawIdentifier);
    const user = yield user_model_1.User.findOne({
        isDeleted: { $ne: true },
        $or: [
            { phone: { $in: phoneVariants } },
            { email: normalizedEmail },
            { email: rawIdentifier },
        ],
    }).select("+password");
    if (!user) {
        const err = new Error("Invalid mobile number/email or password.");
        err.status = 401;
        throw err;
    }
    const isMatch = yield bcryptjs_1.default.compare(password, user.password || "");
    if (!isMatch) {
        const err = new Error("Invalid mobile number/email or password.");
        err.status = 401;
        throw err;
    }
    const token = generateToken({
        _id: String(user._id),
        role: user.role,
        email: user.email || "",
        tokenVersion: Number((_a = user.tokenVersion) !== null && _a !== void 0 ? _a : 0),
        permissions: Array.isArray(user.permissions) ? user.permissions : [],
        assignedBranches: Array.isArray(user.assignedBranches) ? user.assignedBranches : [],
    });
    user.password = undefined;
    return { user, token };
});
const GENERIC_OTP_SENT_MSG = "If an account with this mobile number has a linked email address, a 6-digit OTP code has been sent.";
// 📧 1. Request OTP to Linked Email (non-enumerating, hashed OTP, 10-min expiry)
const requestEmailOtp = (phone) => __awaiter(void 0, void 0, void 0, function* () {
    if (!phone) {
        const err = new Error("Please provide a mobile number.");
        err.status = 400;
        throw err;
    }
    (0, exports.assertSmtpConfigured)();
    const phoneVariants = (0, exports.getBdPhoneVariants)(phone);
    const user = yield user_model_1.User.findOne({
        isDeleted: { $ne: true },
        phone: { $in: phoneVariants },
    }).select("+resetOtpLastSentAt");
    // Do not reveal whether the phone exists or has a linked email
    if (!user || !user.email) {
        return { message: GENERIC_OTP_SENT_MSG };
    }
    // Defense-in-depth per-account 60s cooldown (silent so existence is never leaked)
    const previousLastSentAt = user.resetOtpLastSentAt || null;
    const lastSentAt = previousLastSentAt ? new Date(previousLastSentAt).getTime() : 0;
    if (lastSentAt && Date.now() - lastSentAt < 60 * 1000) {
        return { message: GENERIC_OTP_SENT_MSG };
    }
    // Cryptographically secure 6-digit OTP generation
    const otp = crypto_1.default.randomInt(100000, 1000000).toString();
    const otpHash = hashOtp(otp);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes validity
    yield user_model_1.User.updateOne({ _id: user._id }, {
        $set: {
            resetOtp: otpHash,
            resetOtpExpires: expiresAt,
            resetOtpAttempts: 0,
            resetOtpLastSentAt: new Date(),
        },
    });
    const { from: senderEmail } = getSmtpSettings();
    const transporter = createMailTransporter();
    try {
        yield transporter.sendMail({
            from: `"Barcode Restaurant" <${senderEmail}>`,
            to: user.email,
            subject: "Your Password Reset OTP Code",
            html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; background-color: #f9fafb; color: #333;">
          <div style="max-width: 500px; margin: 0 auto; background: #ffffff; padding: 24px; border-radius: 8px; border: 1px solid #e5e7eb;">
            <h2 style="color: #f97316; margin-top: 0;">Barcode Restaurant</h2>
            <p style="font-size: 15px; color: #4b5563;">Hello,</p>
            <p style="font-size: 15px; color: #4b5563;">Your 6-digit OTP code to reset your password is:</p>
            <div style="text-align: center; margin: 24px 0;">
              <span style="font-size: 32px; font-weight: bold; background: #f3f4f6; padding: 12px 24px; border-radius: 8px; color: #111827; letter-spacing: 6px; display: inline-block;">
                ${otp}
              </span>
            </div>
            <p style="font-size: 14px; color: #6b7280;">This OTP code will expire in <strong>10 minutes</strong>.</p>
            <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
            <p style="font-size: 12px; color: #9ca3af; margin-bottom: 0;">If you did not request a password reset, please ignore this email.</p>
          </div>
        </div>
      `,
        });
    }
    catch (mailErr) {
        // Clear unsent OTP and restore cooldown timestamp so a transient mail failure doesn't lock out the user
        yield user_model_1.User.updateOne({ _id: user._id }, {
            $set: {
                resetOtp: null,
                resetOtpExpires: null,
                resetOtpAttempts: 0,
                resetOtpLastSentAt: previousLastSentAt,
            },
        });
        // eslint-disable-next-line no-console
        console.error("[Auth] Failed to send password reset OTP email:", mailErr);
        const err = new Error("Unable to send OTP email right now. Please try again later or contact Customer Support.");
        err.status = 503;
        throw err;
    }
    return { message: GENERIC_OTP_SENT_MSG };
});
// 🔑 2. Verify OTP & Reset Password (atomic attempt tracking + timing-safe hash check + session revocation)
const resetPasswordWithOtp = (payload) => __awaiter(void 0, void 0, void 0, function* () {
    const { phone, otp, newPassword } = payload;
    if (!phone || !otp || !newPassword) {
        const err = new Error("Phone number, OTP, and new password are required.");
        err.status = 400;
        throw err;
    }
    if (newPassword.length < 8 ||
        newPassword.length > 128 ||
        !/[a-z]/.test(newPassword) ||
        !/[A-Z]/.test(newPassword) ||
        !/[0-9]/.test(newPassword)) {
        const err = new Error("Password must be 8–128 characters and include uppercase, lowercase, and a number.");
        err.status = 400;
        throw err;
    }
    const phoneVariants = (0, exports.getBdPhoneVariants)(phone);
    const user = yield user_model_1.User.findOne({
        isDeleted: { $ne: true },
        phone: { $in: phoneVariants },
    }).select("+resetOtp +resetOtpExpires +resetOtpAttempts");
    if (!user || !user.resetOtp) {
        const err = new Error("Invalid or expired OTP code.");
        err.status = 400;
        throw err;
    }
    const now = new Date();
    const otpExpires = user.resetOtpExpires ? new Date(user.resetOtpExpires) : null;
    if (!otpExpires || now.getTime() > otpExpires.getTime()) {
        yield user_model_1.User.updateOne({ _id: user._id }, { $set: { resetOtp: null, resetOtpExpires: null, resetOtpAttempts: 0 } });
        const err = new Error("Invalid or expired OTP code.");
        err.status = 400;
        throw err;
    }
    // Atomically claim one attempt before comparing so concurrent requests cannot bypass the 5-attempt cap
    const claimed = yield user_model_1.User.findOneAndUpdate({
        _id: user._id,
        resetOtp: { $ne: null },
        resetOtpExpires: { $gt: now },
        resetOtpAttempts: { $lt: 5 },
    }, { $inc: { resetOtpAttempts: 1 } }, { new: true }).select("+resetOtp +resetOtpAttempts");
    if (!claimed || !claimed.resetOtp) {
        yield user_model_1.User.updateOne({ _id: user._id, resetOtpAttempts: { $gte: 5 } }, { $set: { resetOtp: null, resetOtpExpires: null, resetOtpAttempts: 0 } });
        const err = new Error("Too many invalid OTP attempts. For your security, this OTP code has been invalidated. Please request a new OTP.");
        err.status = 429;
        throw err;
    }
    const inputHash = hashOtp(otp);
    const storedHash = String(claimed.resetOtp);
    if (!timingSafeOtpEqual(storedHash, inputHash)) {
        if (Number(claimed.resetOtpAttempts || 0) >= 5) {
            yield user_model_1.User.updateOne({ _id: claimed._id }, { $set: { resetOtp: null, resetOtpExpires: null, resetOtpAttempts: 0 } });
            const err = new Error("Too many invalid OTP attempts. For your security, this OTP code has been invalidated. Please request a new OTP.");
            err.status = 429;
            throw err;
        }
        const err = new Error("Invalid or expired OTP code.");
        err.status = 400;
        throw err;
    }
    // Hash new password directly so we can update atomically and revoke all active JWTs via tokenVersion
    const rounds = Number(config_1.default.bcrypt_salt_rounds) || 12;
    const hashedPassword = yield bcryptjs_1.default.hash(newPassword, rounds);
    const updated = yield user_model_1.User.findOneAndUpdate({ _id: claimed._id, resetOtp: storedHash }, {
        $set: {
            password: hashedPassword,
            resetOtp: null,
            resetOtpExpires: null,
            resetOtpAttempts: 0,
        },
        $inc: { tokenVersion: 1 },
    }, { new: true });
    if (!updated) {
        const err = new Error("Invalid or expired OTP code.");
        err.status = 400;
        throw err;
    }
    return { message: "Password updated successfully." };
});
// সেশন হাইড্রেশন → GET /api/auth/me
const getMe = (userId) => __awaiter(void 0, void 0, void 0, function* () {
    const user = yield user_model_1.User.findOne({ _id: userId, isDeleted: { $ne: true } });
    if (!user) {
        const err = new Error("User not found");
        err.status = 404;
        throw err;
    }
    return user;
});
// Logout → bump tokenVersion so the presented JWT cannot be reused
const logoutUser = (userId) => __awaiter(void 0, void 0, void 0, function* () {
    yield user_model_1.User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
});
exports.AuthService = {
    registerUser,
    loginUser,
    requestEmailOtp,
    resetPasswordWithOtp,
    getMe,
    logoutUser,
};

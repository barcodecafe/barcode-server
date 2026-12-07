import { z } from "zod";
import { marketingAttributionZodSchema } from "../marketing/marketing.attribution";

// Bangladeshi mobile number validation regex
const BD_PHONE = /^(?:\+?880|0)1[3-9]\d{8}$/;

// Strict Email Regex
const STRICT_EMAIL = /^[^\s@.][^\s@]*@[^\s@.]+(?:\.[^\s@.]+)+$/;

// 🎯 ইমেইল অপশনাল ও ফাঁকা স্ট্রিং "" হলেও যেন Zod এরর না দেয়
const optionalEmailSchema = z
  .string()
  .trim()
  .optional()
  .or(z.literal(""))
  .refine(
    (val) => !val || val === "" || (STRICT_EMAIL.test(val) && z.string().email().safeParse(val).success),
    { message: "Please enter a valid email address" }
  );

// 🎯 ফোন নম্বর অপশনাল ও ফাঁকা স্ট্রিং "" হ্যান্ডলিং
const optionalPhoneSchema = z
  .string()
  .trim()
  .optional()
  .or(z.literal(""))
  .refine(
    (val) => !val || val === "" || BD_PHONE.test(val),
    { message: "Enter a valid Bangladeshi mobile number (e.g. 01712345678)" }
  );

// 🎯 বাধ্যতামূলক ফোন নম্বর স্কিমা
const requiredPhoneSchema = z
  .string()
  .trim()
  .min(1, "Mobile number is required")
  .refine((val) => BD_PHONE.test(val), {
    message: "Enter a valid Bangladeshi mobile number (e.g. 01712345678)",
  });

// Strong password rule shared by registration and password reset
export const strongPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must not exceed 128 characters")
  .regex(/[a-z]/, "Password must contain a lowercase letter")
  .regex(/[A-Z]/, "Password must contain an uppercase letter")
  .regex(/[0-9]/, "Password must contain a number");

// 🎯 ১. সাইনআপ ভ্যালিডেশন
export const registerValidationSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
      email: optionalEmailSchema,
      password: strongPasswordSchema,
      phone: optionalPhoneSchema,
      mobile: optionalPhoneSchema, // ফ্রন্টএন্ড mobile পাঠালেও সাপোর্ট করবে
      pickArea: z.string().max(200).optional(),
      address: z.string().max(500).optional(),
      attribution: marketingAttributionZodSchema,
    })
    .refine(
      (data) => !!(data.phone || data.mobile || (data.email && data.email !== "")),
      {
        message: "Please provide a valid mobile number or email address for registration",
        path: ["phone"],
      }
    ),
});

// 🎯 ২. লগইন ভ্যালিডেশন (Phone অথবা Email যেকোনো একটি বাধ্যতামূলক)
export const loginValidationSchema = z.object({
  body: z
    .object({
      email: optionalEmailSchema,
      phone: optionalPhoneSchema,
      mobile: optionalPhoneSchema,
      password: z.string().min(1, "Password is required").max(128),
    })
    .refine(
      (data) => !!(data.phone || data.mobile || (data.email && data.email !== "")),
      {
        message: "Please provide a valid mobile number or email address",
        path: ["phone"], // এরর মেসেজ দেখানোর জন্য
      }
    ),
});

// 📧 ৩. Email OTP রিকোয়েস্ট ভ্যালিডেশন
export const requestOtpValidationSchema = z.object({
  body: z.object({
    phone: requiredPhoneSchema,
  }),
});

// 🔑 ৪. OTP দিয়ে পাসওয়ার্ড রিসেট ভ্যালিডেশন
export const resetPasswordOtpValidationSchema = z.object({
  body: z.object({
    phone: requiredPhoneSchema,
    otp: z
      .string()
      .trim()
      .length(6, "OTP must be exactly 6 digits")
      .regex(/^\d+$/, "OTP must contain numbers only"),
    newPassword: strongPasswordSchema,
  }),
});

// 👤 ৫. প্রোফাইল আপডেট ভ্যালিডেশন (PATCH /api/users/me)
export const updateMeValidationSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, "Name cannot be empty").max(100, "Name is too long").optional(),
    email: optionalEmailSchema,
    pickArea: z.string().trim().max(200).optional(),
    address: z.string().trim().max(500).optional(),
    currentPassword: z.string().max(128).optional(),
  }),
});
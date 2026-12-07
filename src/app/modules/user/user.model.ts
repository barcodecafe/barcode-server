import { Schema, model } from 'mongoose';
import bcrypt from 'bcryptjs';
import config from '../../config';
import { IUser } from './user.interface';
import { marketingAttributionSchema } from '../marketing/marketing.attribution';

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    
    // 🎯 ইমেইল: sparse: true + set
    email: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      set: (v: string) => (v === '' ? undefined : v),
    },

    // 🎯 ফোন: sparse: true + set
    phone: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
      set: (v: string) => (v === '' ? undefined : v),
    },

    password: { type: String, required: true, select: false },
    
    role: {
      type: String,
      enum: ['user', 'rider', 'manager', 'restaurant_manager', 'admin', 'super_admin', 'superadmin'],
      default: 'user',
      required: true,
    },

    permissions: {
      type: [String],
      default: [],
    },

    assignedBranches: {
      type: [Number],
      default: [],
    },

    pickArea: { type: String, default: '' },
    address: { type: String, default: '' },
    vehicle: { type: String, default: '' },
    riderStatus: { type: String, enum: ['Available', 'Busy'], default: 'Available' },
    riderApprovalStatus: {
      type: String,
      enum: ['none', 'pending', 'approved', 'rejected'],
      default: 'none',
    },
    employmentType: {
      type: String,
      enum: ['permanent', 'freelance'],
      default: 'permanent',
    },
    commissionRate: { type: Number, default: 0 },
    agencyName: { type: String, default: '', trim: true },
    favorites: { type: [Number], default: [] },
    points: { type: Number, default: 0, min: 0 },
    
    // 🎯 মেম্বারশিপ আইডি: sparse: true + set
    membershipId: { 
      type: String, 
      unique: true, 
      sparse: true, 
      trim: true,
      set: (v: string) => (v === '' ? undefined : v),
    },
    
    membershipQr: { type: String, default: '' },

    // 🔑 🔑 🔑 Password Reset / OTP Field 🔑 🔑 🔑
    resetOtp: { type: String, default: null, select: false },
    resetOtpExpires: { type: Date, default: null, select: false },
    resetOtpAttempts: { type: Number, default: 0, select: false },
    resetOtpLastSentAt: { type: Date, default: null, select: false },

    // 🔒 Incremented on password reset/change or logout to revoke old JWTs
    tokenVersion: { type: Number, default: 0 },

    attribution: { type: marketingAttributionSchema, default: undefined },

    isDeleted: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(_doc, ret: any) {
        ret.id = ret._id?.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.password;
        delete ret.isDeleted;
        delete ret.resetOtp;        // Security: API রেসপন্সে যেন OTP না দেখায়
        delete ret.resetOtpExpires; // Security: API রেসপন্সে যেন Expire time না দেখায়
        delete ret.resetOtpAttempts;
        delete ret.resetOtpLastSentAt;
        delete ret.tokenVersion;
        if (ret.role !== 'rider' && ret.riderApprovalStatus === 'none') {
          delete ret.vehicle;
          delete ret.riderStatus;
          delete ret.riderApprovalStatus;
        }
        return ret;
      },
    },
  }
);

// 🎯 পাসওয়ার্ড হ্যাশিং — সেভের আগে (bcrypt)
userSchema.pre('save', async function (this: any, next) {
  if (this.isModified('password') && this.password) {
    const rounds = Number(config.bcrypt_salt_rounds) || 12;
    this.password = await bcrypt.hash(this.password, rounds);
  }
  next();
});

// ── Indexes ────────────────────────────────────────────────────────────────
// `role` had no index at all, so listing the rider fleet or finding the next
// available rider scanned every user document. email/phone/membershipId are
// already indexed via their `unique: true` declarations above.
userSchema.index({ role: 1, isDeleted: 1 }); // rider fleet, admin user list
userSchema.index({ role: 1, isDeleted: 1, riderStatus: 1 }); // next-available-rider lookup
userSchema.index({ isDeleted: 1, createdAt: -1 }); // admin customer registry

export const User = model<IUser>('User', userSchema);
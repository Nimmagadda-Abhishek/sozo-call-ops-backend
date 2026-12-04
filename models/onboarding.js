const { randomInt } = require('node:crypto');
const mongoose = require('mongoose');

const invoiceFields = {
    plan: String,
    billing: String,
    subtotal: Number,
    tax: Number,
    billingAddress: String,
    issuerId: String,
};

const subscriptionOrder = new mongoose.Schema({
    ...invoiceFields,
    orderId: String,
    paymentId: String,
    amount: Number,
    currency: String,
    status: String,
    paidAt: Date,
}, { _id: false });

const onboardingSchema = mongoose.Schema(
    {
        businessId: {
            type: String,
            required: true,
            unique: true,
            immutable: true,
        },
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        mobile: {
            type: String,
            required: true,
            trim: true,
            match: /^\+?[0-9][0-9\s-]{5,22}[0-9]$/,
            validate(value) {
                const digits = value.replace(/\D/g, '').length;
                return digits >= 7 && digits <= 15;
            },
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            maxlength: 254,
            match: /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/,
        },
        businessName: {
            type: String,
            required: true,
            trim: true,
            maxlength: 120,
        },
        plan: {
            type: String,
            trim: true,
            enum: ['Starter', 'Growth', 'Professional'],
            required() {
                return this.billing !== undefined;
            },
        },
        billing: {
            type: String,
            trim: true,
            enum: ['monthly', 'annual'],
            required() {
                return this.plan !== undefined;
            },
        },
        subscriptionChangedAt: Date,
        subscriptionOrders: { type: [subscriptionOrder], select: false },
        payment: {
            ...invoiceFields,
            orderId: { type: String, unique: true, sparse: true },
            paymentId: String,
            amount: Number,
            currency: String,
            status: { type: String, enum: ['pending', 'paid'] },
            paidAt: Date,
        },
        dailyCallTarget: { type: Number, min: 1, max: 1000 },
        owner: {
            passwordHash: { type: String, select: false },
            mustChangePassword: Boolean,
            sessionHash: { type: String, select: false, unique: true, sparse: true },
            sessionExpires: Date,
        },
    },
    { timestamps: true }
);

onboardingSchema.index({ 'subscriptionOrders.orderId': 1 }, { unique: true, sparse: true });

onboardingSchema.statics.register = async function (details) {
    const slug = details.businessName.normalize('NFKD')
        .replace(/\p{Mark}/gu, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 27)
        .replace(/-+$/, '') || 'BUSINESS';
    const start = randomInt(900);
    for (let attempt = 0; attempt < 900; attempt++) {
        const suffix = 100 + (start + attempt) % 900;
        try {
            return await this.create({ ...details, businessId: `SOZO-${slug}-${suffix}` });
        } catch (error) {
            if (error.code !== 11000 || !error.keyPattern?.businessId) throw error;
        }
    }
    const error = new Error('No business IDs are available for this business name.');
    error.code = 'BUSINESS_ID_EXHAUSTED';
    throw error;
};

const Onboarding = mongoose.model('Onboarding', onboardingSchema);

module.exports = Onboarding;

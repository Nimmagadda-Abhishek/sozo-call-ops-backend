const { createHash } = require('node:crypto');
const InvoiceProfile = require('../models/invoiceProfile');
const { checkoutConfig, razorpay } = require('../config/razorpay');

const prices = new Map([['Starter', 500000], ['Growth', 1000000], ['Professional', 2000000]]);
const periods = ['monthly', 'annual'];

function quote(plan, billing, taxBps) {
    if (!prices.has(plan) || !periods.includes(billing)) return null;
    const subtotal = prices.get(plan) * (billing === 'annual' ? 9.6 : 1);
    const tax = Math.round(subtotal * taxBps / 10000);
    return { subtotal, tax, amount: subtotal + tax, currency: 'INR' };
}

function billingAddress(input) {
    if (typeof input !== 'string' || input.trim().length < 8 || input.length > 350) return undefined;
    return input.trim().replace(/\s+/g, ' ');
}

function profile() {
    return InvoiceProfile.findById('issuer').select('-_id -__v').lean();
}

async function snapshot() {
    const issuer = await profile();
    if (!issuer) return undefined;
    const id = createHash('sha256').update(JSON.stringify(issuer)).digest('hex');
    try {
        await InvoiceProfile.updateOne({ _id: id }, { $setOnInsert: issuer }, { upsert: true });
    } catch (error) {
        if (error.code !== 11000) throw error;
    }
    return id;
}

function invoiceIssuer(id) {
    return id ? InvoiceProfile.findById(id).select('-_id -__v').lean() : null;
}

async function placeOrder(payment, receipt) {
    const { keyId } = checkoutConfig();
    const { amount, currency } = payment;
    const order = await razorpay('/orders', { amount, currency, receipt });
    if (!/^order_[a-zA-Z0-9]+$/.test(order.id) || order.amount !== amount || order.currency !== currency) {
        throw new Error('Unexpected Razorpay order');
    }
    return { key: keyId, orderId: order.id, amount, currency };
}

function matchesCapture(order, payment) {
    return payment.status === 'captured' && payment.order_id === order.orderId &&
        payment.amount === order.amount && payment.currency === order.currency &&
        /^pay_[a-zA-Z0-9]+$/.test(payment.id);
}

function invoiceRecord(business, payment) {
    const { orderId, paymentId, amount, currency, status, paidAt, subtotal, tax, billingAddress, issuerId } = payment;
    return {
        orderId, paymentId, amount, currency, status, paidAt, subtotal, tax, billingAddress, issuerId,
        plan: payment.plan ?? business.plan, billing: payment.billing ?? business.billing,
        businessName: business.businessName, businessId: business.businessId, email: business.email,
        invoiceNumber: paymentId ? 'SOZO-' + paymentId.slice(4) : undefined,
    };
}

module.exports = { quote, billingAddress, profile, snapshot, invoiceIssuer, placeOrder, matchesCapture, invoiceRecord };

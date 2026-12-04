const { randomBytes } = require('node:crypto');
const Onboarding = require('../models/onboarding');
const { checkoutConfig, razorpay, validSignature } = require('../config/razorpay');
const { quote, billingAddress, snapshot, placeOrder, matchesCapture, invoiceRecord, invoiceIssuer } = require('../services/billing');
const { workspace } = require('./owner');

async function startSubscription(req, res) {
    const { plan, billing } = req.body ?? {};
    const { issues, taxBps } = checkoutConfig();
    const price = quote(plan, billing, taxBps);
    const address = billingAddress(req.body?.billingAddress);
    if (!price || !address) return res.status(422).json({ error: 'Choose a paid plan and enter your billing address.' });
    if (issues.length) return res.status(503).json({ error: 'Online checkout is unavailable.' });
    const issuerId = await snapshot();
    if (!issuerId) return res.status(503).json({ error: 'Invoice details are being configured. Contact billing support.' });

    const order = await placeOrder(price, 'sub_' + randomBytes(12).toString('hex'));
    await Onboarding.updateOne({ _id: req.owner._id }, { $push: {
        subscriptionOrders: { ...price, orderId: order.orderId, plan, billing, billingAddress: address, issuerId, status: 'pending' },
    } });
    res.status(201).json(order);
}

async function captureSubscription(payment, ownerId) {
    const filter = { 'subscriptionOrders.orderId': payment.order_id };
    if (ownerId) filter._id = ownerId;
    const business = await Onboarding.findOne(filter).select('+subscriptionOrders');
    const order = business?.subscriptionOrders.find(({ orderId }) => orderId === payment.order_id);
    if (!order || !matchesCapture(order, payment)) return false;
    if (order.status === 'paid') return order.paymentId === payment.id;

    const paidAt = new Date();
    const result = await Onboarding.updateOne({
        _id: business._id,
        subscriptionOrders: { $elemMatch: { orderId: order.orderId, status: 'pending' } },
    }, { $set: {
        'subscriptionOrders.$.status': 'paid', 'subscriptionOrders.$.paymentId': payment.id,
        'subscriptionOrders.$.paidAt': paidAt, plan: order.plan, billing: order.billing,
        'payment.plan': business.payment.plan ?? business.plan, 'payment.billing': business.payment.billing ?? business.billing,
        subscriptionChangedAt: paidAt,
    } });
    return result.modifiedCount === 1 || Boolean(await Onboarding.exists({
        _id: business._id, subscriptionOrders: { $elemMatch: { orderId: order.orderId, paymentId: payment.id, status: 'paid' } },
    }));
}

async function verifySubscription(req, res) {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body ?? {};
    if (typeof orderId !== 'string' || !/^order_[a-zA-Z0-9]+$/.test(orderId) ||
        typeof paymentId !== 'string' || !/^pay_[a-zA-Z0-9]+$/.test(paymentId) ||
        !validSignature(orderId + '|' + paymentId, signature, checkoutConfig().keySecret)) {
        return res.status(400).json({ error: 'Invalid payment details.' });
    }
    const owner = await Onboarding.findOne({ _id: req.owner._id, 'subscriptionOrders.orderId': orderId }).select('+subscriptionOrders');
    if (!owner) return res.status(404).json({ error: 'Order not found.' });
    const order = owner.subscriptionOrders.find((entry) => entry.orderId === orderId);
    if (order.status === 'paid' && order.paymentId === paymentId) return res.json(workspace(owner));
    const payment = await razorpay('/payments/' + paymentId);
    if (payment.id !== paymentId || payment.order_id !== orderId || !await captureSubscription(payment, owner._id)) {
        return res.status(409).json({ error: 'Payment is awaiting confirmation. Try again shortly.' });
    }
    res.json(workspace(await Onboarding.findById(owner._id)));
}

function ledger(business) {
    return [business.payment, ...(business.subscriptionOrders ?? [])]
        .filter((payment) => payment?.paymentId && payment.status === 'paid')
        .map((payment) => invoiceRecord(business, payment))
        .sort((a, b) => (b.paidAt ?? 0) - (a.paidAt ?? 0));
}

async function paymentHistory(req, res) {
    const business = await Onboarding.findById(req.owner._id).select('+subscriptionOrders');
    const payments = ledger(business);
    res.json({
        payments,
        billingAddress: payments.find((payment) => payment.billingAddress)?.billingAddress,
    });
}

async function invoice(req, res) {
    const where = req.owner ? { _id: req.owner._id } : {
        $or: [{ 'payment.paymentId': req.params.id }, { 'subscriptionOrders.paymentId': req.params.id }],
    };
    const business = await Onboarding.findOne(where).select('+subscriptionOrders');
    const record = business && ledger(business).find(({ paymentId }) => paymentId === req.params.id);
    if (!record) return res.status(404).json({ error: 'Invoice not found.' });
    const issuer = await invoiceIssuer(record.issuerId);
    res.json({ ...record, issuer, legacy: !record.billingAddress || !issuer });
}

module.exports = { startSubscription, verifySubscription, captureSubscription, paymentHistory, invoice };

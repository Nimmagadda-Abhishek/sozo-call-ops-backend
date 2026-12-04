const Onboarding = require('../models/onboarding');
const { readDetails } = require('./onboarding');
const { issueCredentials } = require('./owner');
const { checkoutConfig, razorpay, validSignature } = require('../config/razorpay');
const { notifyPayment } = require('../services/notifications');

const { quote, billingAddress, snapshot, placeOrder, matchesCapture } = require('../services/billing');
const { captureSubscription } = require('./subscription');

async function createOrder(req, res) {
    const details = readDetails(req.body);
    const address = billingAddress(req.body?.billingAddress);
    const { taxBps, issues } = checkoutConfig();
    const price = details && quote(details.plan, details.billing, taxBps);
    if (!price || !address) {
        return res.status(422).json({ error: 'Enter valid business details, a billing address, and a paid plan.' });
    }
    if (issues.length) {
        return res.status(503).json({ error: 'Online checkout is unavailable. Please contact SOZO CallOps support.' });
    }

    try {
        const issuerId = await snapshot();
        if (!issuerId) return res.status(503).json({ error: 'Invoice details are being configured. Contact billing support.' });
        const registration = await Onboarding.register({
            ...details, payment: { ...price, billingAddress: address, issuerId, plan: details.plan, billing: details.billing, status: 'pending' },
        });
        const order = await placeOrder(price, registration.businessId);
        await Onboarding.updateOne({ _id: registration._id }, { $set: { 'payment.orderId': order.orderId } });
        return res.status(201).json(order);
    } catch (error) {
        if (error.code === 'BUSINESS_ID_EXHAUSTED') return res.status(409).json({ error: error.message });
        if (error.name === 'ValidationError') return res.status(422).json({ error: 'Check your business details.' });
        console.error('Could not create payment order', error.message);
        return res.status(502).json({ error: 'Could not start checkout. Try again.' });
    }
}

async function recordCapture(registration, payment) {
    const stored = registration.payment;
    if (!matchesCapture(stored, payment)) return false;

    const result = await Onboarding.updateOne({
        _id: registration._id,
        'payment.orderId': stored.orderId,
        $or: [{ 'payment.status': 'pending' }, { 'payment.status': 'paid', 'payment.paymentId': payment.id }],
    }, {
        $set: { 'payment.status': 'paid', 'payment.paymentId': payment.id },
        ...(stored.status === 'pending' ? { $min: { 'payment.paidAt': new Date() } } : {}),
    });
    if (result.matchedCount !== 1) return false;
    await notifyPayment(registration, payment.id);
    return true;
}

async function verifyPayment(req, res) {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body ?? {};
    if (typeof orderId !== 'string' || !/^order_[a-zA-Z0-9]+$/.test(orderId) ||
        typeof paymentId !== 'string' || !/^pay_[a-zA-Z0-9]+$/.test(paymentId)) {
        return res.status(400).json({ error: 'Invalid payment details.' });
    }

    const registration = await Onboarding.findOne({ 'payment.orderId': orderId });
    const { keySecret } = checkoutConfig();
    if (!registration || !validSignature(registration.payment.orderId + '|' + paymentId, signature, keySecret)) {
        return res.status(400).json({ error: 'Invalid payment signature.' });
    }
    if (registration.payment.status === 'paid' && registration.payment.paymentId === paymentId) {
        await notifyPayment(registration, paymentId);
        return issueCredentials(registration, paymentId, keySecret, res);
    }

    try {
        const payment = await razorpay('/payments/' + paymentId);
        if (payment.id === paymentId && await recordCapture(registration, payment)) {
            return await issueCredentials(registration, paymentId, keySecret, res);
        }
        return res.status(409).json({ error: 'Payment is awaiting confirmation. Check again shortly.' });
    } catch (error) {
        console.error('Could not verify payment', error.message);
        return res.status(502).json({ error: 'Could not confirm payment. Check again shortly.' });
    }
}

async function paymentWebhook(req, res) {
    if (!Buffer.isBuffer(req.body) || !validSignature(req.body, req.get('X-Razorpay-Signature'), process.env.RAZORPAY_WEBHOOK_SECRET)) {
        return res.sendStatus(400);
    }
    let event;
    try {
        event = JSON.parse(req.body.toString('utf8'));
    } catch {
        return res.sendStatus(400);
    }
    if (event?.event === 'payment.captured') {
        const payment = event.payload?.payment?.entity;
        if (typeof payment?.order_id === 'string') {
            const registration = await Onboarding.findOne({ 'payment.orderId': payment.order_id });
            if (registration) await recordCapture(registration, payment);
            else await captureSubscription(payment);
        }
    }
    return res.sendStatus(204);
}

module.exports = { createOrder, verifyPayment, paymentWebhook };

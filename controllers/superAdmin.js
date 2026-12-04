const os = require('node:os');
const Onboarding = require('../models/onboarding');
const Telecaller = require('../models/telecaller');
const Email = require('../models/emailNotification');
const Push = require('../models/pushEvent');
const { checkoutConfig } = require('../config/razorpay');

const paid = { 'payment.status': 'paid' };
const orderExists = { 'payment.orderId': { $type: 'string' } };
const ownerExists = { 'owner.passwordHash': { $exists: true } };
const captured = { ...paid, 'payment.paymentId': { $type: 'string' }, 'payment.amount': { $type: 'number' } };
const businessFields = 'businessId businessName name email plan billing payment.orderId payment.paymentId payment.amount payment.currency payment.status payment.paidAt createdAt';
const pageSize = 25;
const paymentRows = [
    { $project: {
        businessId: 1, businessName: 1, name: 1, email: 1, plan: 1, billing: 1, createdAt: 1,
        payment: { $concatArrays: [['$payment'], { $ifNull: ['$subscriptionOrders', []] }] },
    } },
    { $unwind: '$payment' },
    { $set: {
        plan: { $ifNull: ['$payment.plan', '$plan'] },
        billing: { $ifNull: ['$payment.billing', '$billing'] },
    } },
    { $project: { 'payment.billingAddress': 0, 'payment.issuerId': 0 } },
];

async function dashboard(req, res) {
    const [businesses, paidBusinesses, owners, telecallers, pendingOrders, successfulPayments, totals, recent] = await Promise.all([
        Onboarding.countDocuments(),
        Onboarding.countDocuments(paid),
        Onboarding.countDocuments(ownerExists),
        Telecaller.countDocuments(),
        Onboarding.aggregate([...paymentRows, { $match: { ...orderExists, 'payment.status': 'pending' } }, { $count: 'count' }]),
        Onboarding.aggregate([...paymentRows, { $match: captured }, { $count: 'count' }]),
        Onboarding.aggregate([
            ...paymentRows, { $match: captured },
            { $group: { _id: '$payment.currency', amount: { $sum: '$payment.amount' } } },
            { $project: { _id: 0, currency: '$_id', amount: 1 } },
        ]),
        Onboarding.aggregate([...paymentRows, { $match: captured }, { $sort: { 'payment.paidAt': -1, _id: -1 } }, { $limit: 5 }]),
    ]);
    res.json({ businesses, paidBusinesses, owners, telecallers, pendingOrders: pendingOrders[0]?.count ?? 0, successfulPayments: successfulPayments[0]?.count ?? 0, totals, recent });
}

async function records(req, res) {
    const page = Number(req.query.page ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 100000) return res.status(422).json({ error: 'Invalid page.' });
    const section = req.params.section;
    if (section === 'payments' || section === 'invoices') {
        const [report] = await Onboarding.aggregate([
            ...paymentRows, { $match: section === 'invoices' ? captured : orderExists },
            { $sort: { 'payment.paidAt': -1, _id: -1, 'payment.orderId': -1 } },
            { $facet: { items: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }], totals: [{ $count: 'count' }] } },
        ]);
        return res.json({ items: report.items, total: report.totals[0]?.count ?? 0, page, pageSize });
    }
    let model = Onboarding;
    let filter = {};
    let fields = businessFields;
    const sort = { createdAt: -1, _id: -1 };
    switch (section) {
        case 'businesses': break;
        case 'owners': filter = ownerExists; fields = 'businessId businessName name email createdAt'; break;
        case 'telecallers': model = Telecaller; fields = 'businessId name email loginId lastHeartbeatAt createdAt'; break;
        default: return res.status(404).json({ error: 'Report not found.' });
    }
    const [items, total] = await Promise.all([
        model.find(filter).select(fields).sort(sort).skip((page - 1) * pageSize).limit(pageSize).lean(),
        model.countDocuments(filter),
    ]);
    res.json({ items, page, pageSize, total });
}

async function health(req, res) {
    const now = new Date();
    let database = 'unavailable';
    let databaseLatencyMs = null;
    let queues = null;
    try {
        const start = Date.now();
        await Onboarding.db.db.command({ ping: 1 }, { timeoutMS: 3000 });
        databaseLatencyMs = Date.now() - start;
        database = 'reachable';
        const [emailPending, emailFailed, pushPending] = await Promise.all([
            Email.countDocuments({ sentAt: null, attempts: { $lt: 6 } }).maxTimeMS(3000),
            Email.countDocuments({ sentAt: null, attempts: { $gte: 6 } }).maxTimeMS(3000),
            Push.countDocuments({ finishedAt: null, attempts: { $lt: 6 }, nextAttemptAt: { $lte: now } }).maxTimeMS(3000),
        ]);
        queues = { emailPending, emailFailed, pushPending };
    } catch (error) {
        console.error('Platform health check incomplete', error.code ?? error.name);
    }
    res.json({
        checkedAt: now, database, databaseLatencyMs, queues,
        uptimeSeconds: Math.floor(process.uptime()),
        memoryUsedBytes: process.memoryUsage().rss, systemMemoryBytes: os.totalmem(),
        integrations: {
            razorpay: checkoutConfig().issues.length === 0,
            webhook: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
            smtp: Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM),
            firebase: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_PROJECT_ID),
        },
    });
}

module.exports = { dashboard, records, health };

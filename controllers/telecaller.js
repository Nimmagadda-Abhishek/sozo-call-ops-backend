const mongoose = require('mongoose');
const { randomBytes } = require('node:crypto');
const { passwordHash } = require('../config/password');
const Telecaller = require('../models/telecaller');
const Lead = require('../models/lead');
const { readLead } = require('./lead');
const { notifyAssignedPush, notifyFollowUp } = require('../services/pushNotifications');
const { notifyTelecallerCreated, telecallerLinks, notifyAssignedLeads } = require('../services/notifications');

const emptyCounts = { assigned: 0, converted: 0, pending: 0, followUps: 0 };
const publicFields = 'name email mobile loginId createdAt';
const validName = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= limit;

async function listTelecallers(req, res) {
    const { businessId } = req.owner;
    const [callers, counts] = await Promise.all([
        Telecaller.find({ businessId }).select(publicFields).sort({ name: 1, _id: 1 }).lean(),
        Lead.aggregate([
            { $match: { businessId } },
            { $group: {
                _id: '$telecallerId',
                assigned: { $sum: 1 },
                converted: { $sum: { $cond: [{ $eq: ['$status', 'converted'] }, 1, 0] } },
                pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
                followUps: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'pending'] }, { $eq: [{ $type: '$followUpAt' }, 'date'] }, { $ne: ['$followUpDone', true] }] }, 1, 0] } },
            } },
            { $project: { _id: 0, telecallerId: '$_id', assigned: 1, converted: 1, pending: 1, followUps: 1 } },
        ]),
    ]);
    const byCaller = new Map(counts.map(({ telecallerId, ...metrics }) => [String(telecallerId), metrics]));
    res.json(callers.map((caller) => ({ ...caller, counts: byCaller.get(String(caller._id)) ?? emptyCounts })));
}

async function addTelecaller(req, res) {
    const { name, email, mobile } = req.body ?? {};
    if (!validName(name, 100) || typeof email !== 'string' || email.trim().length > 254 ||
        !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.trim()) || typeof mobile !== 'string' ||
        !/^\+?[0-9][0-9 -]{5,22}[0-9]$/.test(mobile.trim()) ||
        !/^\d{7,15}$/.test(mobile.replace(/\D/g, ''))) {
        return res.status(422).json({ error: 'Enter a valid name, email address and mobile number.' });
    }
    try {
        const password = randomBytes(18).toString('base64url');
        const caller = new Telecaller({ businessId: req.owner.businessId, name, email, mobile });
        caller.loginId = 'TC-' + caller._id.toString().toUpperCase();
        caller.passwordHash = await passwordHash(password);
        await caller.save();
        const links = telecallerLinks();
        const emailQueued = await notifyTelecallerCreated(caller, req.owner.businessName, password, links);
        return res.status(201).json({
            _id: caller._id, name: caller.name, email: caller.email, mobile: caller.mobile,
            loginId: caller.loginId, createdAt: caller.createdAt, counts: emptyCounts, password, invite: { ...links, emailQueued },
        });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ error: 'A telecaller with this email already exists in your workspace.' });
        throw error;
    }
}

async function findCaller(req, res, next) {
    const { id } = req.params;
    if (mongoose.isObjectIdOrHexString(id)) {
        req.telecaller = await Telecaller.findOne({ _id: id, businessId: req.owner.businessId }).select(publicFields + ' dailyCallTarget').lean();
    }
    if (!req.telecaller) return res.status(404).json({ error: 'Telecaller not found.' });
    next();
}

async function getTelecaller(req, res) {
    const leads = await Lead.find({ businessId: req.owner.businessId, telecallerId: req.telecaller._id })
        .select('name mobile email status followUpAt followUpDone createdAt').sort({ createdAt: -1, _id: -1 }).lean();
    res.json({ ...req.telecaller, leads });
}

async function addAssignedLead(req, res) {
    const { status, followUpAt } = req.body ?? {};
    const details = readLead(req.body);
    const date = typeof followUpAt === 'string' && followUpAt ? new Date(followUpAt) : undefined;
    if (!details || !['pending', 'converted'].includes(status) ||
        (followUpAt !== undefined && (!date || !Number.isFinite(date.getTime()) || status !== 'pending'))) {
        return res.status(422).json({ error: 'Enter a lead name, valid mobile number, email address and status. If scheduling a follow-up, enter a valid date.' });
    }
    const lead = await Lead.create({
        ...details, businessId: req.owner.businessId, telecallerId: req.telecaller._id, status, followUpAt: date,
    });
    await Promise.all([
        notifyAssignedLeads(req.owner.businessId, [lead]), notifyAssignedPush([lead]),
        ...(date ? [notifyFollowUp(lead)] : []),
    ]);
    res.status(201).json({ _id: lead._id, ...details, status: lead.status, followUpAt: lead.followUpAt, createdAt: lead.createdAt });
}

module.exports = { listTelecallers, addTelecaller, findCaller, getTelecaller, addAssignedLead };

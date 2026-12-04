const mongoose = require('mongoose');
const Lead = require('../models/lead');
const Telecaller = require('../models/telecaller');
const { notifyAssignedLeads } = require('../services/notifications');
const { notifyAssignedPush } = require('../services/pushNotifications');

const pageSize = 10;
const limit = 200;

async function listLeads(req, res) {
    const { businessId } = req.owner;
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
        return res.status(422).json({ error: 'Invalid page.' });
    }
    const filter = { businessId };
    const { search = '', status = '' } = req.query;
    if (typeof search !== 'string' || search.length > 120 || !['', 'pending', 'converted'].includes(status)) {
        return res.status(422).json({ error: 'Invalid lead filters.' });
    }
    if (status) filter.status = status;
    if (search.trim()) {
        const escaped = search.trim().replace(/[.*+?^{}$()|[\]\\]/g, '\\$&');
        filter.$or = ['name', 'mobile', 'email'].map((field) => ({ [field]: { $regex: escaped, $options: 'i' } }));
    }
    const [leads, total] = await Promise.all([
        Lead.find(filter).select('name mobile email status followUpAt createdAt telecallerId')
            .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
        Lead.countDocuments(filter),
    ]);
    const callers = await Telecaller.find({
        businessId, _id: { $in: leads.map(({ telecallerId }) => telecallerId) },
    }).select('name').lean();
    const names = new Map(callers.map((caller) => [String(caller._id), caller.name]));
    res.json({ leads: leads.map((lead) => ({ ...lead, telecallerName: names.get(String(lead.telecallerId)) })), total, pageSize });
}

function readLead(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return;
    const { name, email, mobile } = input;
    if (![name, email, mobile].every((field) => typeof field === 'string')) return;
    const record = { name: name.trim(), email: email.trim().toLowerCase(), mobile: mobile.trim() };
    if (!record.name || record.name.length > 120 || record.email.length > 254 || record.mobile.length > 24 ||
        !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(record.email) ||
        !/^\+?[0-9][0-9 -]{5,22}[0-9]$/.test(record.mobile) ||
        !/^\d{7,15}$/.test(record.mobile.replace(/\D/g, ''))) return;
    return record;
}

async function addLeads(req, res) {
    const { businessId } = req.owner;
    const { leads, assignment, telecallerId } = req.body ?? {};
    if (!Array.isArray(leads) || !leads.length || leads.length > limit || !['equal', 'single'].includes(assignment)) {
        return res.status(422).json({ error: 'Provide 1 to 200 leads and choose an assignment method.' });
    }
    const records = leads.map(readLead);
    const invalid = records.findIndex((record) => !record);
    if (invalid !== -1) return res.status(422).json({ error: 'Check the name, mobile number or email for lead ' + (invalid + 1) + '.' });

    const filter = { businessId };
    if (assignment === 'single') {
        if (!mongoose.isObjectIdOrHexString(telecallerId)) return res.status(422).json({ error: 'Select a telecaller.' });
        filter._id = telecallerId;
    }
    const callers = await Telecaller.find(filter).select('_id').sort({ _id: 1 }).lean();
    if (!callers.length) return res.status(422).json({ error: 'Select a telecaller from your workspace or add one first.' });

    if (assignment === 'equal') {
        const workload = await Lead.aggregate([
            { $match: { businessId, status: 'pending' } },
            { $group: { _id: '$telecallerId', count: { $sum: 1 } } },
        ]);
        const counts = new Map(workload.map(({ _id, count }) => [String(_id), count]));
        callers.sort((a, b) => (counts.get(String(a._id)) ?? 0) - (counts.get(String(b._id)) ?? 0));
    }
    const saved = await Lead.insertMany(records.map((record, index) => ({
        ...record, businessId, telecallerId: callers[index % callers.length]._id, status: 'pending',
    })));
    await Promise.all([notifyAssignedLeads(businessId, saved), notifyAssignedPush(saved)]);
    res.status(201).json({ created: records.length });
}

module.exports = { listLeads, addLeads, readLead };

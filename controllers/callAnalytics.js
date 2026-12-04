const mongoose = require('mongoose');
const CallActivity = require('../models/callActivity');
const Lead = require('../models/lead');
const Telecaller = require('../models/telecaller');

async function logCall(req, res) {
    const { leadId, outcome } = req.body ?? {};
    if (!mongoose.isObjectIdOrHexString(leadId) || !['interested', 'not-interested', 'call-again'].includes(outcome)) {
        return res.status(422).json({ error: 'Choose an assigned lead and a call outcome.' });
    }
    const { businessId, _id: telecallerId } = req.caller;
    if (!await Lead.exists({ _id: leadId, businessId, telecallerId })) {
        return res.status(404).json({ error: 'Assigned lead not found.' });
    }
    await CallActivity.create({ businessId, telecallerId, leadId, outcome });
    res.sendStatus(204);
}

async function telecallerAnalytics(req, res) {
    const { businessId, dailyCallTarget } = req.owner;
    const day = 86400000;
    const offset = 330 * 60000;
    const now = new Date();
    const today = new Date(Math.floor((now.getTime() + offset) / day) * day - offset);
    const week = new Date(today.getTime() - 6 * day);
    const rows = await CallActivity.aggregate([
        { $match: { businessId, telecallerId: req.telecaller._id, createdAt: { $gte: week, $lte: now } } },
        { $group: {
            _id: { day: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Asia/Kolkata' } }, outcome: '$outcome' },
            count: { $sum: 1 },
        } },
    ]);
    const totals = { calls: 0, interested: 0, notInterested: 0, callAgain: 0 };
    const daily = Array.from({ length: 7 }, (_, index) => ({
        date: new Date(week.getTime() + index * day + offset).toISOString().slice(0, 10),
        calls: 0,
    }));
    const byDate = new Map(daily.map((entry) => [entry.date, entry]));
    for (const { _id, count } of rows) {
        totals.calls += count;
        const key = { interested: 'interested', 'not-interested': 'notInterested', 'call-again': 'callAgain' }[_id.outcome];
        if (key) totals[key] += count;
        byDate.get(_id.day).calls += count;
    }
    res.json({
        totals, daily, callsToday: daily[6].calls,
        dailyCallTarget: req.telecaller.dailyCallTarget ?? dailyCallTarget ?? null,
    });
}

async function saveDailyTarget(req, res) {
    const target = req.body?.target;
    if (!Number.isInteger(target) || target < 1 || target > 1000) {
        return res.status(422).json({ error: 'Enter a daily target between 1 and 1,000 calls.' });
    }
    await Telecaller.updateOne({ _id: req.telecaller._id, businessId: req.owner.businessId }, { $set: { dailyCallTarget: target } });
    res.sendStatus(204);
}

module.exports = { logCall, telecallerAnalytics, saveDailyTarget };

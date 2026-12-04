const Lead = require('../models/lead');
const CallActivity = require('../models/callActivity');
const Telecaller = require('../models/telecaller');

async function ownerReport(req, res) {
    const days = Number(req.query.days ?? 7);
    if (![7, 14, 30].includes(days)) return res.status(422).json({ error: 'Invalid reporting period.' });

    const { businessId } = req.owner;
    const now = new Date();
    const dayMs = 86400000;
    const offset = 330 * 60000;
    const startToday = Math.floor((now.getTime() + offset) / dayMs) * dayMs - offset;
    const start = startToday - (days - 1) * dayMs;
    const openFollowUp = { businessId, status: 'pending', followUpDone: { $ne: true }, followUpAt: { $type: 'date' } };
    const [pipeline, calls, team, upcoming, due] = await Promise.all([
        Lead.aggregate([
            { $match: { businessId } },
            { $group: { _id: { status: '$status', stage: '$mobileStatus' }, count: { $sum: 1 } } },
        ]),
        CallActivity.aggregate([
            { $match: { businessId, createdAt: { $gte: new Date(start), $lte: now } } },
            { $group: {
                _id: {
                    date: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Asia/Kolkata' } },
                    caller: '$telecallerId', outcome: '$outcome',
                },
                count: { $sum: 1 },
            } },
        ]),
        Telecaller.find({ businessId }).select('name loginId').lean(),
        Lead.find(openFollowUp).select('name telecallerId followUpAt').sort({ followUpAt: 1, _id: 1 }).limit(5).lean(),
        Lead.countDocuments({ ...openFollowUp, followUpAt: { $lte: now } }),
    ]);
    const stages = new Map();
    let converted = 0;
    let open = 0;
    for (const { _id, count } of pipeline) {
        if (_id.status === 'converted') {
            converted += count;
        } else {
            open += count;
            const stage = _id.stage?.trim().toLowerCase() || 'new';
            stages.set(stage, (stages.get(stage) ?? 0) + count);
        }
    }

    const daily = Array.from({ length: days }, (_, index) => ({
        date: new Date(start + index * dayMs + offset).toISOString().slice(0, 10), calls: 0,
    }));
    const byDate = new Map(daily.map((row) => [row.date, row]));
    const byCaller = new Map(team.map((caller) => [String(caller._id), {
        id: String(caller._id), name: caller.name, calls: 0, interested: 0, notInterested: 0, callAgain: 0, other: 0,
    }]));
    const outcomes = { interested: 0, notInterested: 0, callAgain: 0, other: 0 };
    const keys = new Map([['interested', 'interested'], ['not-interested', 'notInterested'], ['call-again', 'callAgain']]);
    let callCount = 0;
    for (const { _id, count } of calls) {
        const key = keys.get(_id.outcome) ?? 'other';
        outcomes[key] += count;
        callCount += count;
        byDate.get(_id.date).calls += count;
        const caller = byCaller.get(String(_id.caller));
        if (caller) {
            caller.calls += count;
            caller[key] += count;
        }
    }

    res.json({
        days, generatedAt: now, open, converted, due, callCount, outcomes, daily,
        pipeline: [...stages].map(([stage, count]) => ({ stage, count })).sort((a, b) => b.count - a.count),
        telecallerCount: team.filter((caller) => caller.loginId).length,
        performance: [...byCaller.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name)),
        followUps: upcoming.map((lead) => ({
            id: String(lead._id), name: lead.name, date: lead.followUpAt,
            assigned: byCaller.get(String(lead.telecallerId))?.name ?? 'Unassigned',
        })),
    });
}

module.exports = { ownerReport };

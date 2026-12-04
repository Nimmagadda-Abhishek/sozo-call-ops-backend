const mongoose = require('mongoose');
const Lead = require('../models/lead');
const CallActivity = require('../models/callActivity');
const { readLead } = require('./lead');
const { notifyAssignedPush, notifyFollowUp, queuePush } = require('../services/pushNotifications');

const scope = (req) => ({ businessId: req.caller.businessId, telecallerId: req.caller._id });
const validId = mongoose.isObjectIdOrHexString;
const day = 86400000;
const offset = 330 * 60000;
const bodyError = { error: 'Provide valid lead details.' };
const missingLead = { error: 'Lead not found.' };

const fields = {
    name: ['name'], mobile: ['phone', 'mobile'], email: ['email'],
    country: ['country', 'interestCountry', 'interestedCountry'], course: ['course', 'interestedProgram'],
    intake: ['intake'], budget: ['budget', 'budgetRange'], source: ['source'], leadType: ['leadType'],
    interestedLevel: ['interestedLevel'], percentage: ['percentage'],
};

function leadInput(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return;
    const result = {};
    for (const [target, aliases] of Object.entries(fields)) {
        const value = aliases.map((alias) => input[alias]).find((item) => item !== undefined);
        if (value === undefined) continue;
        if (typeof value !== 'string' || value.length > 254) return;
        result[target] = value.trim();
    }
    const consent = input.consentRecording ?? input.recordingConsent ?? input.consent;
    if (consent !== undefined) {
        if (typeof consent !== 'boolean') return;
        result.consentRecording = consent;
    }
    return result;
}

function leadResponse(lead, caller) {
    const { _id, name, mobile, email, country, course, intake, budget, source, leadType,
        interestedLevel, percentage, consentRecording, status, mobileStatus, lastContactedAt, lastOutcome, createdAt } = lead;
    return { _id, name, phone: mobile, email, country, course, intake, budget, source, leadType, interestedLevel,
        percentage, consentRecording, status: status === 'converted' ? 'converted' : mobileStatus ?? 'new',
        lastContactedAt, lastOutcome, createdAt, assignedTo: caller.loginId };
}

async function findLead(req, res, next) {
    if (validId(req.params.id)) req.lead = await Lead.findOne({ ...scope(req), _id: req.params.id }).lean();
    if (!req.lead) return res.status(404).json(missingLead);
    next();
}

async function list(req, res) {
    const leads = await Lead.find(scope(req)).sort({ createdAt: -1, _id: -1 }).lean();
    res.json({ data: leads.map((lead) => leadResponse(lead, req.caller)) });
}

function detail(req, res) {
    res.json({ data: leadResponse(req.lead, req.caller) });
}

async function create(req, res) {
    const bulk = req.path.endsWith('/bulk');
    const inputs = bulk ? req.body?.leads : [req.body];
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > 200) {
        return res.status(422).json({ error: 'Provide 1 to 200 leads.' });
    }
    const leads = inputs.map((row) => {
        const data = leadInput(row);
        const contact = readLead(data);
        return contact ? { ...data, ...contact, ...scope(req), status: 'pending' } : undefined;
    });
    const invalid = leads.findIndex((lead) => !lead);
    if (invalid >= 0) return res.status(422).json({ error: 'Check name, phone and email for lead ' + (invalid + 1) + '.' });
    const saved = await Lead.insertMany(leads);
    await notifyAssignedPush(saved);
    res.status(201).json({ data: bulk ? { count: saved.length } : leadResponse(saved[0], req.caller) });
}

function followUpFields(value, note, priority) {
    const date = typeof value === 'string' ? new Date(value) : null;
    if (!date || !Number.isFinite(date.getTime()) ||
        (note !== undefined && (typeof note !== 'string' || note.length > 2000)) ||
        (priority !== undefined && !['low', 'medium', 'high'].includes(priority))) return;
    return { followUpAt: date, followUpNote: note?.trim() ?? '', followUpPriority: priority ?? 'medium', followUpDone: false };
}

async function update(req, res) {
    const body = req.body ?? {};
    const input = leadInput(body);
    if (!input || (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.length > 2000))) {
        return res.status(422).json(bodyError);
    }
    const contacts = ['name', 'email', 'mobile'];
    for (const field of contacts) {
        if (input[field] !== undefined && !readLead({
            name: 'Lead', email: 'valid@example.com', mobile: '1234567890', [field]: input[field],
        })) return res.status(422).json(bodyError);
    }
    if (input.email !== undefined) input.email = input.email.toLowerCase();
    const onStatus = req.path.endsWith('/status');
    const status = typeof body.status === 'string' ? body.status.trim() : '';
    if (onStatus && (!status || status.length > 64)) return res.status(422).json({ error: 'Provide a valid lead status.' });
    const lowered = status.toLowerCase();
    const promoting = onStatus && (['converted', 'student'].includes(lowered) ||
        (['interested', 'qualified', 'ready to apply'].includes(lowered) &&
         typeof body.interestCountry === 'string' && typeof body.course === 'string'));
    if (onStatus) {
        input.mobileStatus = status;
        if (promoting) input.status = 'converted';
        else {
            input.lastOutcome = status;
            input.lastContactedAt = new Date();
        }
    }
    const scheduled = body.followUpDate ?? body.followUpAt;
    const follow = scheduled === undefined ? undefined : followUpFields(scheduled, body.notes, body.priority);
    if (scheduled !== undefined && !follow) return res.status(422).json({ error: 'Provide a valid follow-up date.' });
    if (follow) Object.assign(input, follow);
    if (!Object.keys(input).length) return res.status(422).json({ error: 'Provide a lead change.' });
    const lead = await Lead.findOneAndUpdate({ ...scope(req), _id: req.lead._id }, { $set: input }, { returnDocument: 'after', runValidators: true });
    if (!lead) return res.status(404).json(missingLead);
    if (onStatus && !promoting) {
        const outcomes = new Map([['interested', 'interested'], ['not interested', 'not-interested'], ['declined', 'not-interested'], ['call again', 'call-again']]);
        await CallActivity.create({ ...scope(req), leadId: lead._id, outcome: outcomes.get(lowered) ?? 'other' });
    }
    if (onStatus && body.notes?.trim()) {
        await require('../models/mobileRecord').create({ ...scope(req), leadId: lead._id, kind: 'note', text: body.notes.trim() });
    }
    await Promise.all([queuePush('updated', lead), ...(follow ? [notifyFollowUp(lead)] : [])]);
    res.json({ success: true, ...(promoting ? { message: 'Lead converted to a student.' } : {}), data: leadResponse(lead, req.caller) });
}

function startOfToday() {
    return Math.floor((Date.now() + offset) / day) * day - offset;
}

async function queue(req, res) {
    const leads = await Lead.find({ ...scope(req), status: 'pending' }).sort({ createdAt: -1 }).lean();
    const now = startOfToday();
    const data = { newLeads: [], missedFollowups: [], oldLeads: [] };
    for (const lead of leads) {
        const bucket = lead.followUpAt && !lead.followUpDone && lead.followUpAt.getTime() < now
            ? 'missedFollowups' : lead.lastContactedAt || lead.mobileStatus ? 'oldLeads' : 'newLeads';
        data[bucket].push(leadResponse(lead, req.caller));
    }
    res.json({ data });
}

function followUpResponse(lead, caller) {
    return { id: String(lead._id), leadId: String(lead._id), leadName: lead.name, phone: lead.mobile,
        userId: caller.loginId, scheduledAt: lead.followUpAt, note: lead.followUpNote, done: Boolean(lead.followUpDone) };
}

async function listFollowUps(req, res) {
    const now = startOfToday();
    const leads = await Lead.find({ ...scope(req), followUpAt: { $lt: new Date(now + 2 * day) }, followUpDone: { $ne: true } })
        .sort({ followUpAt: 1 }).lean();
    const data = { overdue: [], today: [], tomorrow: [] };
    for (const lead of leads) {
        const date = lead.followUpAt.getTime();
        data[date < now ? 'overdue' : date < now + day ? 'today' : 'tomorrow'].push(followUpResponse(lead, req.caller));
    }
    res.json({ data });
}

async function scheduleFollowUp(req, res) {
    const { leadId, scheduledAt, note, priority } = req.body ?? {};
    const scheduled = followUpFields(scheduledAt, note, priority);
    if (!validId(leadId) || !scheduled) return res.status(422).json({ error: 'Provide an assigned lead and valid schedule.' });
    const previous = await Lead.findOneAndUpdate({ ...scope(req), _id: leadId }, { $set: scheduled });
    if (!previous) return res.status(404).json(missingLead);
    const lead = { ...previous.toObject(), ...scheduled };
    if (previous.followUpAt?.getTime() !== scheduled.followUpAt.getTime() || previous.followUpDone) await notifyFollowUp(lead);
    res.status(201).json({ data: followUpResponse(lead, req.caller) });
}

async function completeFollowUp(req, res) {
    const filter = { ...scope(req), _id: req.lead._id, followUpAt: { $type: 'date' } };
    const changed = await Lead.findOneAndUpdate({ ...filter, followUpDone: { $ne: true } }, { $set: { followUpDone: true } }, { returnDocument: 'after' });
    const lead = changed ?? await Lead.findOne(filter);
    if (!lead) return res.status(404).json({ error: 'Follow-up not found.' });
    if (changed) await queuePush('follow-up-completed', lead);
    res.json({ data: followUpResponse(lead, req.caller) });
}

async function dashboard(req, res) {
    const leads = await Lead.find(scope(req)).select('status mobileStatus lastContactedAt followUpAt followUpDone followUpPriority').lean();
    const counts = () => ({ low: 0, medium: 0, high: 0 });
    const followUpsByStatusAndPriority = { pending: counts(), completed: counts(), missed: counts(), rejected: counts() };
    let totalFollowUps = 0;
    let leadsYouHaveContacted = 0;
    let pendingLeads = 0;
    let newLeads = 0;
    for (const lead of leads) {
        if (lead.status === 'pending') pendingLeads++;
        if (lead.lastContactedAt) leadsYouHaveContacted++;
        if (lead.status === 'pending' && !lead.mobileStatus) newLeads++;
        if (!lead.followUpAt) continue;
        totalFollowUps++;
        const status = lead.followUpDone ? 'completed' : lead.followUpAt.getTime() < startOfToday() ? 'missed' : 'pending';
        followUpsByStatusAndPriority[status][lead.followUpPriority ?? 'medium']++;
    }
    res.json({ data: { totalLeads: leads.length, newLeads, leadsYouHaveContacted, pendingLeads, totalFollowUps, followUpsByStatusAndPriority } });
}

function studentResponse(lead, caller) {
    return { ...leadResponse(lead, caller), id: String(lead._id), leadId: String(lead._id), convertedBy: caller.loginId };
}

async function createStudent(req, res) {
    const { leadId, email, phone } = req.body ?? {};
    const filter = scope(req);
    if (validId(leadId)) filter._id = leadId;
    else if (!leadId && typeof email === 'string' && typeof phone === 'string' && email.trim() && phone.trim()) {
        filter.email = email.trim().toLowerCase();
        filter.mobile = phone.trim();
    } else return res.status(422).json({ error: 'Provide an assigned lead ID or matching email and phone.' });
    const matches = await Lead.find(filter).select('_id').limit(2);
    if (matches.length !== 1) return res.status(matches.length ? 409 : 404).json({ error: 'An individual assigned lead could not be identified.' });
    const lead = await Lead.findOneAndUpdate({ ...scope(req), _id: matches[0]._id }, { $set: { status: 'converted' } }, { returnDocument: 'after' });
    if (!lead) return res.status(404).json(missingLead);
    await queuePush('updated', lead);
    res.status(201).json({ data: studentResponse(lead, req.caller) });
}

async function listStudents(req, res) {
    const leads = await Lead.find({ ...scope(req), status: 'converted' }).sort({ updatedAt: -1 }).lean();
    res.json({ data: leads.map((lead) => studentResponse(lead, req.caller)) });
}

module.exports = { scope, findLead, list, detail, create, update, queue, listFollowUps, scheduleFollowUp, completeFollowUp, dashboard, createStudent, listStudents };

const { createHmac, timingSafeEqual } = require('node:crypto');
const mongoose = require('mongoose');
const MobileRecord = require('../models/mobileRecord');
const MobileActivity = require('../models/mobileActivity');
const Telecaller = require('../models/telecaller');
const Lead = require('../models/lead');
const { scope } = require('./mobileLeads');

const validId = mongoose.isObjectIdOrHexString;
const noteTypes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
const audioTypes = new Set(['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/m4a', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm']);
const expiryMs = 30 * 60000;
const validText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

function mediaBase() {
    try {
        const base = new URL(process.env.MOBILE_API_PUBLIC_URL);
        return base.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash &&
            (process.env.MOBILE_SIGNING_SECRET?.length ?? 0) >= 32 ? base.href.replace(/\/$/, '') : undefined;
    } catch {
        return undefined;
    }
}

function mediaSignature(id, expires) {
    return createHmac('sha256', process.env.MOBILE_SIGNING_SECRET).update('media:' + id + ':' + expires).digest('hex');
}

function recordResponse(record, caller, leadName) {
    const base = record.mime && mediaBase();
    const expires = Date.now() + expiryMs;
    const url = base ? base + '/mobile-media/' + record._id + '?expires=' + expires + '&signature=' + mediaSignature(record._id, expires) : undefined;
    return {
        _id: record._id, leadId: String(record.leadId), leadName, userId: caller.loginId, userGxId: caller.loginId,
        createdAt: record.createdAt,
        ...(record.kind === 'note' ? { text: record.text, attachmentName: record.fileName, attachmentUri: url }
            : { uri: url, durationSec: record.durationSec }),
    };
}

async function listRecords(req, res) {
    const { leadId } = req.query;
    if (leadId !== undefined && !validId(leadId)) return res.status(422).json({ error: 'Provide a valid lead ID.' });
    const kind = req.path === '/notes' ? 'note' : 'recording';
    const leads = await Lead.find({ ...scope(req), ...(leadId ? { _id: leadId } : {}) }).select('name').lean();
    const names = new Map(leads.map((lead) => [String(lead._id), lead.name]));
    const records = await MobileRecord.find({ ...scope(req), kind, leadId: { $in: leads.map((lead) => lead._id) } })
        .sort({ createdAt: -1 }).limit(500).lean();
    res.json({ data: records.map((record) => recordResponse(record, req.caller, names.get(String(record.leadId)))) });
}

async function addRecord(req, res) {
    const { leadId, text, durationSec } = req.body ?? {};
    const kind = req.path === '/notes' ? 'note' : 'recording';
    if (!validId(leadId)) return res.status(422).json({ error: 'Provide a valid lead ID.' });
    const lead = await Lead.findOne({ ...scope(req), _id: leadId }).select('name consentRecording').lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (kind === 'note' && !validText(text, 4000) && !(text === '' && req.file)) {
        return res.status(422).json({ error: 'Provide note text or an attachment.' });
    }
    if (kind === 'recording' && !lead.consentRecording) {
        return res.status(403).json({ error: 'Recording consent is required for this lead.' });
    }
    const duration = Number(durationSec);
    if (kind === 'recording' && (!req.file || !Number.isFinite(duration) || duration < 0 || duration > 86400)) {
        return res.status(422).json({ error: 'Provide a recording file and valid duration.' });
    }
    if (req.file && !(kind === 'note' ? noteTypes : audioTypes).has(req.file.mimetype)) {
        return res.status(415).json({ error: 'Unsupported file type.' });
    }
    if (req.file && !mediaBase()) return res.status(503).json({ error: 'Mobile file storage is not configured.' });
    const record = await MobileRecord.create({
        ...scope(req), leadId, kind, text: kind === 'note' ? text.trim() : undefined,
        durationSec: kind === 'recording' ? duration : undefined,
        ...(req.file ? { mime: req.file.mimetype, fileName: req.file.originalname.slice(0, 160), file: req.file.buffer } : {}),
    });
    res.status(201).json({ data: recordResponse(record, req.caller, lead.name) });
}

async function media(req, res) {
    const { id } = req.params;
    const { expires, signature } = req.query;
    const now = Date.now();
    if (!mediaBase() || !validId(id) || typeof expires !== 'string' || !/^\d{13}$/.test(expires) ||
        Number(expires) <= now || Number(expires) > now + expiryMs ||
        typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature) ||
        !timingSafeEqual(Buffer.from(signature), Buffer.from(mediaSignature(id, expires)))) return res.sendStatus(404);
    const record = await MobileRecord.findById(id).select('+file');
    if (!record?.file || !await Lead.exists({ _id: record.leadId, businessId: record.businessId, telecallerId: record.telecallerId,
        ...(record.kind === 'recording' ? { consentRecording: true } : {}) })) return res.sendStatus(404);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).type(record.mime);
    res.send(Buffer.from(record.file));
}

async function heartbeat(req, res) {
    await Telecaller.updateOne({ _id: req.caller._id }, { $set: {
        lastHeartbeatAt: new Date(), lastHeartbeatMetadata: req.body ?? {},
    } });
    res.json({ success: true });
}

async function startTask(req, res) {
    const { taskName, metadata } = req.body ?? {};
    if (!validText(taskName, 120)) return res.status(422).json({ error: 'Provide a task name.' });
    const task = await MobileActivity.create({ ...scope(req), kind: 'task', action: taskName.trim(), metadata });
    res.status(201).json({ taskId: String(task._id) });
}

async function endTask(req, res) {
    const { taskId } = req.params;
    if (!validId(taskId)) return res.status(404).json({ error: 'Task not found.' });
    const filter = { _id: taskId, ...scope(req), kind: 'task' };
    const finished = await MobileActivity.updateOne({ ...filter, endedAt: { $exists: false } },
        { $set: { endedAt: new Date(), endMetadata: req.body } });
    if (!finished.matchedCount && !await MobileActivity.exists(filter)) return res.status(404).json({ error: 'Task not found.' });
    res.json({ success: true });
}

async function logActivity(req, res) {
    const { action, module, metadata, productivityScore } = req.body ?? {};
    if (!validText(action, 120) || !validText(module, 120) ||
        (productivityScore !== undefined && (typeof productivityScore !== 'number' || productivityScore < 0 || productivityScore > 100))) {
        return res.status(422).json({ error: 'Provide valid activity details.' });
    }
    await MobileActivity.create({ ...scope(req), kind: 'log', action, module, metadata, productivityScore });
    res.status(201).json({ success: true });
}

module.exports = { listRecords, addRecord, media, heartbeat, startTask, endTask, logActivity };

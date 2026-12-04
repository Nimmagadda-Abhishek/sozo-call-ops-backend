const { randomUUID } = require('node:crypto');
const { initializeApp, applicationDefault, cert } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');
const PushEvent = require('../models/pushEvent');
const Lead = require('../models/lead');
const Telecaller = require('../models/telecaller');

const messages = {
    assigned: ['New lead assignment', 'Open CallOps to view your newly assigned leads.'],
    updated: ['Lead updated', 'Open CallOps to view the latest lead details.'],
    'follow-up-scheduled': ['Follow-up scheduled', 'Open CallOps to see the scheduled callback.'],
    'follow-up-due': ['Follow-up due', 'A scheduled callback is due. Open CallOps for details.'],
    'follow-up-completed': ['Follow-up completed', 'The callback has been marked complete.'],
};

async function queuePush(kind, { businessId, telecallerId, _id: leadId }, options = {}) {
    const { count, scheduledAt } = options;
    const key = kind === 'follow-up-due' ? 'due:' + leadId + ':' + scheduledAt.toISOString() : randomUUID();
    try {
        await PushEvent.updateOne({ _id: key }, { $setOnInsert: {
            kind, businessId, telecallerId, leadId, count, scheduledAt,
            nextAttemptAt: kind === 'follow-up-due' ? scheduledAt : new Date(),
        } }, { upsert: true });
    } catch (error) {
        if (error.code !== 11000) console.error('Could not queue mobile notification', error.code ?? error.name);
    }
}

async function notifyAssignedPush(records) {
    const callers = new Map();
    for (const lead of records) {
        const id = String(lead.telecallerId);
        const entry = callers.get(id);
        callers.set(id, { lead: entry?.lead ?? lead, count: (entry?.count ?? 0) + 1 });
    }
    await Promise.all([...callers.values()].map(({ lead, count }) => queuePush('assigned',
        { businessId: lead.businessId, telecallerId: lead.telecallerId, _id: count === 1 ? lead._id : undefined }, { count })));
}

async function notifyFollowUp(lead) {
    await Promise.all([
        queuePush('follow-up-scheduled', lead),
        queuePush('follow-up-due', lead, { scheduledAt: new Date(lead.followUpAt) }),
    ]);
}

async function deliver(messaging, event) {
    if (event.kind === 'follow-up-due' && !await Lead.exists({
        _id: event.leadId, businessId: event.businessId, telecallerId: event.telecallerId,
        followUpAt: event.scheduledAt, followUpDone: { $ne: true },
    })) return;
    const caller = await Telecaller.findOne({
        _id: event.telecallerId, businessId: event.businessId, mobileRefreshExpires: { $gt: new Date() },
        pushToken: { $exists: true },
    }).select('+pushToken');
    if (!caller) return;
    const [title, body] = messages[event.kind];
    try {
        await messaging.send({
            token: caller.pushToken, notification: { title, body },
            data: { type: event.kind, ...(event.leadId ? { leadId: String(event.leadId) } : {}), ...(event.count ? { count: String(event.count) } : {}) },
            android: { ttl: 3600000, notification: { channelId: 'callops' } },
        });
    } catch (error) {
        if (error.code !== 'messaging/registration-token-not-registered') throw error;
        await Telecaller.updateOne({ _id: caller._id, pushToken: caller.pushToken }, { $unset: { pushToken: 1 } });
    }
}

function startPushNotifications() {
    const secret = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (!secret && !process.env.GOOGLE_APPLICATION_CREDENTIALS && !process.env.FIREBASE_PROJECT_ID) return;
    let messaging;
    try {
        const account = secret ? JSON.parse(secret) : null;
        if (secret && (account?.type !== 'service_account' || !account.project_id || !account.client_email || !account.private_key)) {
            throw new Error('Expected a Firebase Admin service account');
        }
        messaging = getMessaging(initializeApp({
            credential: account ? cert(account) : applicationDefault(),
            projectId: account ? account.project_id : (process.env.FIREBASE_PROJECT_ID || undefined),
        }, 'callops-push'));
    } catch {
        console.error('Firebase push could not initialize. Check the backend Firebase credentials.');
        return;
    }
    let running = false;
    async function drain() {
        if (running) return;
        running = true;
        try {
            for (let index = 0; index < 20; index++) {
                const lease = new Date(Date.now() + 120000);
                const job = await PushEvent.findOneAndUpdate({
                    finishedAt: null, attempts: { $lt: 6 }, nextAttemptAt: { $lte: new Date() },
                }, { $set: { nextAttemptAt: lease }, $inc: { attempts: 1 } }, { sort: { nextAttemptAt: 1 }, returnDocument: 'after' });
                if (!job) break;
                const claim = { _id: job._id, nextAttemptAt: lease };
                try {
                    await deliver(messaging, job);
                    await PushEvent.updateOne(claim, { $set: { finishedAt: new Date() } });
                } catch (error) {
                    console.error('FCM delivery failed', error.code ?? error.name);
                    await PushEvent.updateOne(claim, { $set: job.attempts >= 6 ? { finishedAt: new Date() } :
                        { nextAttemptAt: new Date(Date.now() + 30000 * 2 ** job.attempts) } });
                }
            }
        } catch (error) {
            console.error('FCM queue processing failed', error.code ?? error.name);
        } finally {
            running = false;
        }
    }
    const timer = setInterval(() => void drain(), 15000);
    timer.unref();
    void drain();
}

module.exports = { startPushNotifications, queuePush, notifyAssignedPush, notifyFollowUp };

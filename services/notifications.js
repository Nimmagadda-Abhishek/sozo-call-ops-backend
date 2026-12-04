const { randomUUID } = require('node:crypto');
const Email = require('../models/emailNotification');
const Telecaller = require('../models/telecaller');
const { createMailer } = require('../config/mailer');

const maxAttempts = 6;
const leaseMs = 120000;

function publicUrl(value, path) {
    try {
        const url = new URL(value);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return undefined;
        return path ? new URL(path, url).href : url.href;
    } catch {
        return undefined;
    }
}

function signIn(path) {
    const url = publicUrl(process.env.PUBLIC_APP_URL, path);
    return url ? '\nSign in: ' + url : '';
}

function telecallerLinks() {
    return {
        appUrl: publicUrl(process.env.TELECALLER_APP_URL),
        signInUrl: publicUrl(process.env.PUBLIC_APP_URL, '/telecaller/login'),
    };
}

async function enqueue(id, to, subject, text) {
    if (!to) return false;
    try {
        await Email.updateOne({ _id: id }, {
            $setOnInsert: { to, subject, text, nextAttemptAt: new Date() },
        }, { upsert: true });
        return true;
    } catch (error) {
        if (error.code === 11000) return true;
        console.error('Could not queue notification', error.code ?? error.name);
        return false;
    }
}

function notifyPayment(registration, paymentId) {
    const { email, businessName, businessId, plan, billing, payment } = registration;
    const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: payment.currency }).format(payment.amount / 100);
    return enqueue('payment:' + paymentId, email, 'SOZO CallOps payment confirmed',
        ['Payment confirmed for ' + businessName + '.', 'Business ID: ' + businessId,
            'Plan: ' + plan + ' (' + billing + ')', 'Amount paid: ' + amount, 'Payment reference: ' + paymentId,
            'Use the credentials shown after checkout.' + signIn('/owner/login')].join('\n'));
}

function notifyTelecallerCreated(caller, businessName, password, { appUrl, signInUrl }) {
    return enqueue('telecaller:' + caller._id, caller.email, 'Your SOZO CallOps account is ready', [
        'Your telecaller account for ' + businessName + ' is ready.',
        'Telecaller ID: ' + caller.loginId,
        'Email: ' + caller.email,
        'Initial password: ' + password,
        '',
        'Sign in with your Telecaller ID or email and the password above.',
        ...(appUrl ? ['Telecaller app: ' + appUrl] : []),
        ...(signInUrl ? ['Web sign-in: ' + signInUrl] : []),
    ].join('\n'));
}

async function notifyAssignedLeads(businessId, records) {
    const counts = new Map();
    for (const record of records) {
        const id = String(record.telecallerId);
        const existing = counts.get(id);
        counts.set(id, { count: (existing?.count ?? 0) + 1, firstLeadId: existing?.firstLeadId ?? record._id });
    }
    try {
        const callers = await Telecaller.find({ businessId, _id: { $in: [...counts.keys()] } }).select('email name loginId').lean();
        await Promise.all(callers.filter((caller) => caller.loginId).map((caller) => {
            const { count, firstLeadId } = counts.get(String(caller._id));
            return enqueue('assignment:' + firstLeadId, caller.email, 'New leads assigned in SOZO CallOps',
                'You have ' + count + (count === 1 ? ' new lead assignment.' : ' new lead assignments.') +
                '\nOpen your workspace to see the lead details.' + signIn('/telecaller/dashboard'));
        }));
    } catch (error) {
        console.error('Could not queue lead assignment notifications', error.code ?? error.name);
    }
}

function notifyPasswordChanged(owner) {
    return enqueue('password:' + randomUUID(), owner.email, 'Your SOZO CallOps password changed',
        'The owner password for ' + owner.businessName + ' was changed. If you did not make this change, contact SOZO CallOps support.');
}

function startEmailNotifications() {
    const mailer = createMailer();
    if (!mailer) {
        console.warn('Email delivery is paused until SMTP is configured. Notifications will queue.');
        return;
    }
    let running = false;
    async function drain() {
        if (running) return;
        running = true;
        try {
            for (let index = 0; index < 10; index++) {
                const now = Date.now();
                const lease = new Date(now + leaseMs);
                const email = await Email.findOneAndUpdate(
                    { sentAt: null, attempts: { $lt: maxAttempts }, nextAttemptAt: { $lte: new Date(now) } },
                    { $set: { nextAttemptAt: lease }, $inc: { attempts: 1 } },
                    { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
                );
                if (!email) return;
                const claim = { _id: email._id, nextAttemptAt: lease };
                const redacted = email._id.startsWith('telecaller:') ? { text: '[Invitation credentials removed]' } : {};
                try {
                    await mailer.sendMail({
                        to: email.to, subject: email.subject, text: email.text,
                    });
                } catch (error) {
                    await Email.updateOne(claim, { $set: {
                        lastError: String(error.code ?? error.name),
                        ...(email.attempts >= maxAttempts ? redacted : {}),
                        nextAttemptAt: new Date(Date.now() + 60000 * 2 ** (email.attempts - 1)),
                    } });
                    continue;
                }
                await Email.updateOne(claim, { $set: { sentAt: new Date(), ...redacted }, $unset: { lastError: 1 } });
            }
        } catch (error) {
            console.error('Email queue processing failed', error.code ?? error.name);
        } finally {
            running = false;
        }
    }
    const timer = setInterval(() => void drain(), 15000);
    timer.unref();
    void drain();
}

module.exports = { startEmailNotifications, notifyPayment, notifyTelecallerCreated, telecallerLinks, notifyAssignedLeads, notifyPasswordChanged };

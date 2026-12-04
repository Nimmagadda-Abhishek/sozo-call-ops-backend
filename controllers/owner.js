const { createHash, createHmac, randomBytes } = require('node:crypto');
const { passwordHash, matches } = require('../config/password');
const Onboarding = require('../models/onboarding');
const { notifyPasswordChanged } = require('../services/notifications');

const cookieName = 'callops_owner';
const ttl = 8 * 60 * 60 * 1000;
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api/owner' };
const digest = (token) => createHash('sha256').update(token).digest('hex');
const paid = { 'payment.status': 'paid' };

function workspace(owner) {
    const { businessId, businessName, email, mobile, name, plan, billing } = owner;
    const paidAt = owner.payment?.paidAt;
    const start = owner.subscriptionChangedAt ?? paidAt ?? owner.createdAt;
    let subscriptionEndsAt;
    if (start && ['monthly', 'annual'].includes(billing)) {
        const end = new Date(start);
        const day = end.getUTCDate();
        end.setUTCDate(1);
        end.setUTCMonth(end.getUTCMonth() + (billing === 'annual' ? 12 : 1));
        const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
        end.setUTCDate(Math.min(day, lastDay));
        subscriptionEndsAt = end;
    }
    return { businessId, businessName, email, mobile, name, plan, billing, subscriptionEndsAt,
        subscriptionEndEstimated: Boolean(subscriptionEndsAt && !paidAt), mustChangePassword: owner.owner.mustChangePassword };
}

async function issueCredentials(registration, paymentId, secret, res) {
    const filter = { _id: registration._id, ...paid, 'payment.paymentId': paymentId };
    const owner = await Onboarding.findOne(filter).select('+owner.passwordHash');
    if (!owner) return res.status(409).json({ error: 'Payment is awaiting confirmation.' });

    const password = createHmac('sha256', secret)
        .update('callops-owner:' + owner.businessId + ':' + paymentId)
        .digest('base64url').slice(0, 24);
    if (!owner.owner.passwordHash) {
        const hash = await passwordHash(password);
        const result = await Onboarding.updateOne({ ...filter, 'owner.passwordHash': { $exists: false } },
            { $set: { 'owner.passwordHash': hash, 'owner.mustChangePassword': true } });
        if (result.matchedCount === 1) return res.json({ businessId: owner.businessId, email: owner.email, password });
    }

    const fresh = await Onboarding.findOne({ ...filter, 'owner.mustChangePassword': true }).select('+owner.passwordHash');
    const temporaryPassword = fresh && await matches(password, fresh.owner.passwordHash) ? password : undefined;
    return res.json({ businessId: owner.businessId, email: owner.email, password: temporaryPassword });
}

async function login(req, res) {
    const { identifier, businessId, email, password } = req.body ?? {};
    const invalid = { error: 'Check your business ID or work email and password.' };
    const loginId = identifier ?? businessId ?? email;
    if (typeof loginId !== 'string' || !loginId.trim() || loginId.length > 254 ||
        typeof password !== 'string' || !password || password.length > 128) {
        return res.status(401).json(invalid);
    }
    const normalized = loginId.trim().toLowerCase();
    const filter = normalized.includes('@') ? { email: normalized } : {
        businessId: normalized.startsWith('sozo-') ? normalized.toUpperCase() : normalized,
    };
    // Older clients may send both fields. Keep their workspace constraint.
    if (identifier === undefined && businessId !== undefined && email !== undefined) {
        if (typeof email !== 'string' || email.length > 254 || typeof businessId !== 'string' ||
            businessId.length > 36 || normalized.includes('@')) return res.status(401).json(invalid);
        filter.email = email.trim().toLowerCase();
    }
    const owners = await Onboarding.find({
        ...paid, ...filter, 'owner.passwordHash': { $exists: true },
    }).select('+owner.passwordHash').limit(2);
    if (owners.length > 1) {
        return res.status(401).json({ error: 'This email is linked to multiple workspaces. Sign in with your business ID.' });
    }
    const [owner] = owners;
    if (!owner || !await matches(password, owner.owner.passwordHash)) {
        return res.status(401).json(invalid);
    }
    const token = randomBytes(32).toString('hex');
    const result = await Onboarding.updateOne({ _id: owner._id, ...paid, 'owner.passwordHash': owner.owner.passwordHash },
        { $set: { 'owner.sessionHash': digest(token), 'owner.sessionExpires': new Date(Date.now() + ttl) } });
    if (!result.matchedCount) return res.status(401).json({ error: 'Sign in with your current password.' });
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: ttl }).json(workspace(owner));
}

async function requireOwner(req, res, next) {
    const token = /(?:^|;\s*)callops_owner=([a-f0-9]{64})(?:;|$)/.exec(req.get('Cookie') ?? '')?.[1];
    if (token) {
        req.ownerSession = digest(token);
        req.owner = await Onboarding.findOne({
            ...paid, 'owner.sessionHash': req.ownerSession, 'owner.sessionExpires': { $gt: new Date() },
        }).select('+owner.passwordHash');
    }
    if (!req.owner) return res.status(401).json({ error: 'Sign in to your workspace.' });
    next();
}

function getDashboard(req, res) {
    res.json(workspace(req.owner));
}

async function changePassword(req, res) {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || currentPassword.length > 128 ||
        typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128 ||
        newPassword.trim().length < 12 || newPassword === currentPassword) {
        return res.status(422).json({ error: 'Choose a different password with 12 to 128 characters.' });
    }
    if (!await matches(currentPassword, req.owner.owner.passwordHash)) {
        return res.status(400).json({ error: 'The current password is incorrect.' });
    }
    const token = randomBytes(32).toString('hex');
    const hash = await passwordHash(newPassword);
    const result = await Onboarding.updateOne({
        _id: req.owner._id, ...paid, 'owner.sessionHash': req.ownerSession,
        'owner.passwordHash': req.owner.owner.passwordHash,
    }, { $set: {
        'owner.passwordHash': hash, 'owner.mustChangePassword': false,
        'owner.sessionHash': digest(token), 'owner.sessionExpires': new Date(Date.now() + ttl),
    } });
    if (!result.matchedCount) return res.status(401).json({ error: 'Sign in again to update your password.' });
    await notifyPasswordChanged(req.owner);
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: ttl }).sendStatus(204);
}

async function logout(req, res) {
    await Onboarding.updateOne({ _id: req.owner._id, 'owner.sessionHash': req.ownerSession },
        { $unset: { 'owner.sessionHash': 1, 'owner.sessionExpires': 1 } });
    res.clearCookie(cookieName, cookieOptions).sendStatus(204);
}

module.exports = { workspace, issueCredentials, login, requireOwner, getDashboard, changePassword, logout };

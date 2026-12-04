const { createHash, randomBytes } = require('node:crypto');
const express = require('express');
const { logCall } = require('../controllers/callAnalytics');
const Telecaller = require('../models/telecaller');
const Lead = require('../models/lead');
const { matches } = require('../config/password');

const router = express.Router();
const lifetime = 8 * 60 * 60 * 1000;
const cookie = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api/telecaller' };
const digest = (token) => createHash('sha256').update(token).digest('hex');
const attempts = new Map();
const cleanup = setInterval(() => attempts.clear(), 60_000);
cleanup.unref();

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST' && !req.is('application/json')) return res.status(415).json({ error: 'Use JSON.' });
    next();
});
router.use(express.json({ limit: '4kb' }));

router.post('/login', async (req, res) => {
    const count = attempts.get(req.ip) ?? 0;
    if (count >= 12) return res.status(429).json({ error: 'Too many attempts. Try again shortly.' });
    attempts.set(req.ip, count + 1);
    const { identifier, password } = req.body ?? {};
    const invalid = { error: 'Check your telecaller ID or email and password.' };
    if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 254 ||
        typeof password !== 'string' || !password || password.length > 128) return res.status(401).json(invalid);
    const value = identifier.trim();
    const filter = value.includes('@') ? { email: value.toLowerCase() } : { loginId: value.toUpperCase() };
    const rows = await Telecaller.find({ ...filter, passwordHash: { $exists: true } }).select('+passwordHash').limit(2);
    if (rows.length > 1) return res.status(401).json({ error: 'Use your telecaller ID if your email is registered with multiple businesses.' });
    const [caller] = rows;
    if (!caller || !await matches(password, caller.passwordHash)) return res.status(401).json(invalid);
    const token = randomBytes(32).toString('hex');
    await Telecaller.updateOne({ _id: caller._id }, { $set: { sessionHash: digest(token), sessionExpires: new Date(Date.now() + lifetime) } });
    res.cookie('callops_telecaller', token, { ...cookie, maxAge: lifetime }).sendStatus(204);
});

async function requireCaller(req, res, next) {
    const token = /(?:^|;\s*)callops_telecaller=([a-f0-9]{64})(?:;|$)/.exec(req.get('Cookie') ?? '')?.[1];
    if (token) {
        req.sessionHash = digest(token);
        req.caller = await Telecaller.findOne({ sessionHash: req.sessionHash, sessionExpires: { $gt: new Date() } });
    }
    if (!req.caller) return res.status(401).json({ error: 'Sign in to view your assigned leads.' });
    next();
}

router.post('/calls', requireCaller, logCall);

router.get('/workspace', requireCaller, async (req, res) => {
    const { _id, loginId, name, email, businessId } = req.caller;
    const leads = await Lead.find({ businessId, telecallerId: _id }).select('name mobile email status followUpAt createdAt').sort({ createdAt: -1 }).lean();
    res.json({ loginId, name, email, businessId, leads });
});

router.post('/logout', requireCaller, async (req, res) => {
    await Telecaller.updateOne({ _id: req.caller._id, sessionHash: req.sessionHash }, { $unset: { sessionHash: 1, sessionExpires: 1 } });
    res.clearCookie('callops_telecaller', cookie).sendStatus(204);
});

router.use((error, req, res, next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? 'Telecaller service is unavailable.' : 'Invalid request.' });
});

module.exports = router;

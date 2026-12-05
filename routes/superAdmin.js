const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const express = require('express');
const { dashboard, records, health } = require('../controllers/superAdmin');

const { getProfile, saveProfile } = require('../controllers/invoiceProfile');
const { invoice } = require('../controllers/subscription');
const router = express.Router();
const sessions = new Map();
const lifetime = 60 * 60 * 1000;
const attempts = new Map();
const cookieName = 'callops_platform';
const production = process.env.NODE_ENV === 'production';
const cookie = { path: '/api/super-admin', httpOnly: true, sameSite: production ? 'none' : 'strict', secure: production };
const digest = (input) => createHash('sha256').update(input).digest();
const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, expiry] of sessions) if (expiry <= now) sessions.delete(key);
    for (const [ip, entry] of attempts) if (entry.expires <= now) attempts.delete(ip);
}, 60000);
cleanup.unref();

function sessionKey(req) {
    const token = /(?:^|;\s*)callops_platform=([a-f0-9]{64})(?:;|$)/.exec(req.get('Cookie') ?? '')?.[1];
    return token ? digest(token).toString('hex') : undefined;
}

function requireAdmin(req, res, next) {
    const key = sessionKey(req);
    if (!key || (sessions.get(key) ?? 0) <= Date.now()) {
        return res.status(401).json({ error: 'Sign in as a platform administrator.' });
    }
    next();
}

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST' && !req.is('application/json')) return res.status(415).json({ error: 'Use JSON.' });
    next();
});
router.get('/invoice-profile', requireAdmin, getProfile);
router.post('/invoice-profile', requireAdmin, express.json({ limit: '750kb' }), saveProfile);
router.get('/invoices/:id', requireAdmin, invoice);
router.use(express.json({ limit: '4kb' }));
router.post('/login', (req, res) => {
    const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.SUPER_ADMIN_PASSWORD;
    if (!email || !password || password.length < 16 || password.length > 128) {
        return res.status(503).json({ error: 'Platform administrator sign-in is not configured.' });
    }

    const now = Date.now();
    let attempt = attempts.get(req.ip);
    if (!attempt || attempt.expires <= now) {
        attempt = { count: 0, expires: now + 60000 };
        attempts.set(req.ip, attempt);
    }
    if (++attempt.count > 5) return res.status(429).json({ error: 'Too many attempts. Try again shortly.' });

    const input = req.body ?? {};
    if (typeof input.email !== 'string' || input.email.length > 254 ||
        typeof input.password !== 'string' || input.password.length > 128 ||
        input.email.trim().toLowerCase() !== email ||
        !timingSafeEqual(digest(input.password), digest(password))) {
        return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }
    attempts.delete(req.ip);
    // A new login replaces the single platform administrator session.
    sessions.clear();
    const token = randomBytes(32).toString('hex');
    sessions.set(digest(token).toString('hex'), now + lifetime);
    res.cookie(cookieName, token, { ...cookie, maxAge: lifetime }).sendStatus(204);
});
router.post('/logout', requireAdmin, (req, res) => {
    sessions.delete(sessionKey(req));
    res.clearCookie(cookieName, cookie).sendStatus(204);
});

router.get('/session', requireAdmin, (req, res) => res.sendStatus(204));
router.get('/dashboard', requireAdmin, dashboard);
router.get('/health', requireAdmin, health);
router.get('/records/:section', requireAdmin, records);
router.use((error, req, res, next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error('Platform administration request failed', error.code ?? error.name);
    res.status(status).json({ error: status === 500 ? 'Platform data is temporarily unavailable.' : 'Invalid request.' });
});

module.exports = router;

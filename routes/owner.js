const express = require('express');
const { telecallerAnalytics, saveDailyTarget } = require('../controllers/callAnalytics');
const { ownerReport } = require('../controllers/ownerReport');
const { listLeads, addLeads } = require('../controllers/lead');
const { login, requireOwner, getDashboard, changePassword, logout } = require('../controllers/owner');
const { listTelecallers, addTelecaller, findCaller, getTelecaller, addAssignedLead } = require('../controllers/telecaller');

const { startSubscription, verifySubscription, paymentHistory, invoice } = require('../controllers/subscription');
const router = express.Router();
const attempts = new Map();
const windowMs = 60_000;
const cleanup = setInterval(() => {
    for (const [ip, entry] of attempts) {
        if (entry.until <= Date.now()) attempts.delete(ip);
    }
}, windowMs);
cleanup.unref();

function limitAttempts(req, res, next) {
    const now = Date.now();
    let entry = attempts.get(req.ip);
    if (!entry || entry.until <= now) {
        entry = { count: 0, until: now + windowMs };
        attempts.set(req.ip, entry);
    }
    if (++entry.count > 12) {
        return res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000)))
            .status(429).json({ error: 'Too many attempts. Try again shortly.' });
    }
    next();
}

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'POST' && !req.is('application/json')) {
        return res.status(415).json({ error: 'Use JSON.' });
    }
    next();
});
router.post('/leads', requireOwner, express.json({ limit: '512kb' }), addLeads);
router.use(express.json({ limit: '4kb' }));
router.get('/leads', requireOwner, listLeads);
router.post('/login', limitAttempts, login);
router.get('/dashboard', requireOwner, getDashboard);
router.get('/payments', requireOwner, paymentHistory);
router.get('/invoices/:id', requireOwner, invoice);
router.post('/subscription/orders', limitAttempts, requireOwner, startSubscription);
router.post('/subscription/verify', limitAttempts, requireOwner, verifySubscription);
router.get('/report', requireOwner, ownerReport);
router.post('/password', limitAttempts, requireOwner, changePassword);
router.post('/logout', requireOwner, logout);
router.get('/telecallers', requireOwner, listTelecallers);
router.post('/telecallers', requireOwner, addTelecaller);
router.get('/telecallers/:id', requireOwner, findCaller, getTelecaller);
router.get('/telecallers/:id/analytics', requireOwner, findCaller, telecallerAnalytics);
router.post('/telecallers/:id/analytics/target', requireOwner, findCaller, saveDailyTarget);
router.post('/telecallers/:id/leads', requireOwner, findCaller, addAssignedLead);
router.use((error, req, res, next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    return res.status(status).json({ error: status === 500 ? 'Workspace is temporarily unavailable.' : 'Invalid request.' });
});

module.exports = router;

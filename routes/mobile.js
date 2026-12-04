const express = require('express');
const cors = require('cors');
const multer = require('multer');
const auth = require('../controllers/mobileAuth');
const leads = require('../controllers/mobileLeads');
const records = require('../controllers/mobileRecords');

const router = express.Router();
const json = express.json({ limit: '8kb' });
const uploads = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 6, parts: 8, fieldSize: 8192 } });
const authAttempts = new Map();
const cleanup = setInterval(() => authAttempts.clear(), 60000);
cleanup.unref();

function rateLimit(req, res, next) {
    const count = authAttempts.get(req.ip) ?? 0;
    if (count >= 15) return res.status(429).json({ error: 'Too many authentication attempts. Try again shortly.' });
    authAttempts.set(req.ip, count + 1);
    next();
}

if (process.env.MOBILE_WEB_ORIGIN) {
    router.use(cors({ origin: process.env.MOBILE_WEB_ORIGIN, allowedHeaders: ['Accept', 'Authorization', 'Content-Type', 'ngrok-skip-browser-warning'] }));
}
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.post('/auth/login', rateLimit, json, auth.login);
router.post('/auth/refresh', rateLimit, json, auth.refresh);
router.post('/auth/forgot-password', rateLimit, json, auth.forgotPassword);
router.post('/auth/verify-otp', rateLimit, json, auth.verifyOtp);
router.post('/auth/reset-password', rateLimit, json, auth.resetPassword);
router.post('/auth/logout', auth.requireMobile, json, auth.logout);
router.post('/auth/force-logout', auth.requireMobile, json, auth.logout);
router.put('/auth/change-password', auth.requireMobile, rateLimit, json, auth.changePassword);
router.post('/devices/push-token', auth.requireMobile, json, auth.registerPush);
router.delete('/devices/push-token', auth.requireMobile, auth.unregisterPush);

router.get('/leads', auth.requireMobile, leads.list);
router.get('/leads/my', auth.requireMobile, leads.list);
router.get('/leads/queue', auth.requireMobile, leads.queue);
router.get('/leads/:id', auth.requireMobile, leads.findLead, leads.detail);
router.post('/leads', auth.requireMobile, json, leads.create);
router.post('/leads/bulk', auth.requireMobile, express.json({ limit: '512kb' }), leads.create);
router.patch('/leads/:id', auth.requireMobile, json, leads.findLead, leads.update);
router.patch('/leads/:id/status', auth.requireMobile, json, leads.findLead, leads.update);
router.post('/student', auth.requireMobile, json, leads.createStudent);
router.get('/students', auth.requireMobile, leads.listStudents);
router.get('/telecaller-dashboard', auth.requireMobile, leads.dashboard);
router.get('/follow-ups', auth.requireMobile, leads.listFollowUps);
router.post('/follow-ups', auth.requireMobile, json, leads.scheduleFollowUp);
router.patch(['/follow-ups/:id/complete', '/follow-ups/:id'], auth.requireMobile, leads.findLead, leads.completeFollowUp);

router.get('/notes', auth.requireMobile, records.listRecords);
router.post('/notes', auth.requireMobile, json, uploads.single('attachment'), records.addRecord);
router.get('/recordings', auth.requireMobile, records.listRecords);
router.post('/recordings', auth.requireMobile, uploads.single('recording'), records.addRecord);
router.get('/mobile-media/:id', records.media);
router.post('/activity/heartbeat', auth.requireMobile, json, records.heartbeat);
router.post('/activity/task/start', auth.requireMobile, json, records.startTask);
router.post('/activity/task/end/:taskId', auth.requireMobile, json, records.endTask);
router.post('/activity/log', auth.requireMobile, json, records.logActivity);

router.use((error, req, res, next) => {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413
        : error instanceof multer.MulterError ? 400
        : error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error('Mobile request failed', error.code ?? error.name);
    res.status(status).json({ error: status === 413 ? 'Upload is too large.'
        : status === 500 ? 'Mobile service is temporarily unavailable.' : 'Invalid request.' });
});

module.exports = router;

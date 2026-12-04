const express = require('express');
const { submitOnboarding } = require('../controllers/onboarding');

const router = express.Router();

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

router.post('/', (req, res, next) => {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return res.status(415).json({ error: 'Use JSON' });
    }
    next();
}, express.json({ limit: '8kb', strict: false }), submitOnboarding);

router.all('/', (req, res) => {
    res.set('Allow', 'POST').status(405).json({ error: 'Use POST' });
});

router.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') {
        return res.status(413).json({ error: 'Request too large' });
    }
    if (error.status >= 400 && error.status < 500) {
        return res.status(error.status).json({ error: 'Invalid request' });
    }
    next(error);
});

module.exports = router;

const express = require('express');
const { createOrder, verifyPayment, paymentWebhook } = require('../controllers/payment');

const router = express.Router();

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
router.post('/webhook', express.raw({ type: 'application/json', limit: '256kb' }), paymentWebhook);
router.post('/orders', express.json({ limit: '8kb' }), createOrder);
router.post('/verify', express.json({ limit: '8kb' }), verifyPayment);
router.use((error, req, res, next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error('Payment request failed', error.name);
    res.status(status).json({ error: status === 500 ? 'Could not process payment request.' : 'Invalid payment request.' });
});

module.exports = router;

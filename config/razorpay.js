const { createHmac, timingSafeEqual } = require('node:crypto');

function checkoutConfig() {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    const tax = process.env.RAZORPAY_TAX_BPS?.trim() ?? '';
    const issues = [];

    if (!/^rzp_(test|live)_[a-zA-Z0-9]+$/.test(keyId ?? '')) {
        issues.push('RAZORPAY_KEY_ID must be a Razorpay test or live key ID');
    }
    if (!keySecret) issues.push('RAZORPAY_KEY_SECRET is missing');
    if (!/^\d{1,5}$/.test(tax) || Number(tax) > 10000) {
        issues.push('RAZORPAY_TAX_BPS must be an integer from 0 to 10000');
    }

    return { keyId, keySecret, taxBps: Number(tax), issues };
}

async function razorpay(path, body) {
    const { keyId, keySecret } = checkoutConfig();
    const auth = Buffer.from(keyId + ':' + keySecret);
    const response = await fetch('https://api.razorpay.com/v1' + path, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Basic ' + auth.toString('base64'), 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Razorpay HTTP ' + response.status);
    return response.json();
}

function validSignature(value, signature, secret) {
    if (!secret || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
    const expected = createHmac('sha256', secret).update(value).digest();
    return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

module.exports = { checkoutConfig, razorpay, validSignature };

if (require.main === module) {
    const { join } = require('node:path');
    require('dotenv').config({ path: join(__dirname, '..', '.env'), quiet: true });

    const { issues } = checkoutConfig();
    if (issues.length) {
        for (const issue of issues) console.error(issue);
        process.exitCode = 1;
    } else {
        console.log('Razorpay checkout configuration is present.');
    }
    if (!process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
        console.warn('RAZORPAY_WEBHOOK_SECRET is missing. Webhook verification is unavailable.');
    }
}

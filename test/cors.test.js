const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const express = require('express');
const cors = require('../middleware/cors');

const app = express();
app.use(cors);
app.post('/api/payments/orders', (req, res) => res.sendStatus(201));

const server = app.listen(0, '127.0.0.1');
const listening = new Promise((resolve) => server.once('listening', resolve));
after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('allows credentialed preflight from the production frontend', async () => {
    await listening;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/payments/orders`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'https://soz-callops.vercel.app',
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization,content-type',
        },
    });

    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://soz-callops.vercel.app');
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    assert.match(response.headers.get('access-control-allow-methods'), /POST/);
    assert.match(response.headers.get('access-control-allow-headers'), /Content-Type/i);
});

test('does not grant CORS access to an unlisted origin', async () => {
    await listening;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/payments/orders`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'https://unlisted.example',
            'Access-Control-Request-Method': 'POST',
        },
    });

    assert.equal(response.status, 204);
    assert.equal(response.headers.has('access-control-allow-origin'), false);
});

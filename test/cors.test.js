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

test('allows preflight from any origin without enabling credentials', async () => {
    await listening;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/payments/orders`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'https://any-web-client.example',
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization,content-type',
        },
    });

    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    assert.equal(response.headers.has('access-control-allow-credentials'), false);
    assert.match(response.headers.get('access-control-allow-methods'), /POST/);
    assert.match(response.headers.get('access-control-allow-headers'), /Content-Type/i);
});

test('allows API requests from any origin', async () => {
    await listening;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/payments/orders`, {
        method: 'POST',
        headers: { Origin: 'https://another-web-client.example' },
    });

    assert.equal(response.status, 201);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
});

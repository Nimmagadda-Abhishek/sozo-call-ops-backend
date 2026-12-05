const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const express = require('express');

process.env.NODE_ENV = 'production';
process.env.SUPER_ADMIN_EMAIL = 'admin@example.test';
process.env.SUPER_ADMIN_PASSWORD = 'a-test-password-that-is-long-enough';

const app = express();
app.use('/api/super-admin', require('../routes/superAdmin'));
const server = app.listen(0, '127.0.0.1');
const listening = new Promise((resolve) => server.once('listening', resolve));

after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('production login cookie works for subsequent admin requests', async () => {
    await listening;
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/super-admin`;
    const login = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }),
    });

    assert.equal(login.status, 204);
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /;\s*SameSite=None/i);
    assert.match(setCookie, /;\s*Secure/i);

    const cookie = setCookie.split(';', 1)[0];
    const session = await fetch(`${baseUrl}/session`, { headers: { Cookie: cookie } });
    assert.equal(session.status, 204);
});

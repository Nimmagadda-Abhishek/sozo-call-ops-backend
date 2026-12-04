const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);

async function passwordHash(password, salt = randomBytes(16).toString('hex')) {
    const key = await derive(password, salt, 64, { N: 131072, maxmem: 160 * 1024 * 1024 });
    return salt + ':' + key.toString('hex');
}

async function matches(password, stored) {
    if (!stored) return false;
    const candidate = await passwordHash(password, stored.split(':')[0]);
    return timingSafeEqual(Buffer.from(candidate), Buffer.from(stored));
}

module.exports = { passwordHash, matches };

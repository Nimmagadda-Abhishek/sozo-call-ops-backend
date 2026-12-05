const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const mongoose = require('mongoose');
const SuperAdmin = require('../models/superAdmin');
const { passwordHash } = require('../config/password');

async function seedSuperAdmin() {
    const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.SUPER_ADMIN_PASSWORD;
    if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI before seeding the platform administrator.');
    if (!email || !password || password.length < 16 || password.length > 128) {
        throw new Error('Set a valid SUPER_ADMIN_EMAIL and a SUPER_ADMIN_PASSWORD of 16 to 128 characters.');
    }

    await mongoose.connect(process.env.MONGODB_URI);
    try {
        await SuperAdmin.updateOne(
            { email },
            { $set: { passwordHash: await passwordHash(password) }, $setOnInsert: { email } },
            { upsert: true, runValidators: true },
        );
        console.log('Platform administrator seeded successfully.');
    } finally {
        await mongoose.disconnect();
    }
}

seedSuperAdmin().catch((error) => {
    console.error('Could not seed platform administrator:', error.message);
    process.exitCode = 1;
});

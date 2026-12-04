const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const express = require('express');
const connectDB = require('./config/db');
const Onboarding = require('./models/onboarding');
const onboardingRoutes = require('./routes/onboarding');
const { checkoutConfig } = require('./config/razorpay');
const { startEmailNotifications } = require('./services/notifications');
const { startPushNotifications } = require('./services/pushNotifications');

const app = express();
const port = Number(process.env.ONBOARDING_PORT || 4311);

app.use('/api/onboarding', onboardingRoutes);
app.use('/api/payments', require('./routes/payment'));
app.use('/api/owner', require('./routes/owner'));
app.use('/api/super-admin', require('./routes/superAdmin'));
app.use('/api/telecaller', require('./routes/telecaller'));
app.use('/api', require('./routes/mobile'));
app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
});

async function start() {
    if (!process.env.MONGODB_URI) {
        throw new Error('Set MONGODB_URI in backend/.env or in the environment');
    }
    await connectDB();
    await Onboarding.createIndexes();
    await require('./models/telecaller').createIndexes();
    await require('./models/lead').createIndexes();
    await require('./models/emailNotification').createIndexes();
    await require('./models/pushEvent').createIndexes();
    startEmailNotifications();
    startPushNotifications();

    const { issues } = checkoutConfig();
    if (issues.length) console.warn('Razorpay checkout unavailable in backend/.env or the environment:', issues.join(', '));

    const server = app.listen(port, '127.0.0.1', () => {
        console.log(`Onboarding API listening on http://127.0.0.1:${server.address().port}`);
    });
}

if (require.main === module) {
    start().catch(async (error) => {
        console.error('Could not start onboarding API', error.message);
        await Onboarding.db.close();
        process.exitCode = 1;
    });
}

module.exports = app;

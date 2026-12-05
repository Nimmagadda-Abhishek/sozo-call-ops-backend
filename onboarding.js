const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const express = require('express');
const connectDB = require('./config/db');
const Onboarding = require('./models/onboarding');
const onboardingRoutes = require('./routes/onboarding');
const { checkoutConfig } = require('./config/razorpay');
const { startEmailNotifications } = require('./services/notifications');
const { startPushNotifications } = require('./services/pushNotifications');
const cors = require('./middleware/cors');

const app = express();
const port = Number(process.env.PORT || process.env.ONBOARDING_PORT || 3000);
const host = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true' || process.env.PORT
    ? '0.0.0.0'
    : '127.0.0.1';
const frontend = path.join(__dirname, '..', 'frontend', 'dist');

app.use(cors);
app.get('/api/health', (req, res) => res.sendStatus(200));
app.use('/api/onboarding', onboardingRoutes);
app.use('/api/payments', require('./routes/payment'));
app.use('/api/owner', require('./routes/owner'));
app.use('/api/super-admin', require('./routes/superAdmin'));
app.use('/api/telecaller', require('./routes/telecaller'));
app.use('/api', require('./routes/mobile'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(frontend));
app.get(/.*/, (req, res, next) => {
    if (!req.accepts('html') || path.extname(req.path)) return next();
    res.sendFile(path.join(frontend, 'index.html'), (error) => {
        if (error?.status === 404) return next();
        if (error) next(error);
    });
});
app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
});

async function start() {
    if (!process.env.MONGODB_URI) {
        throw new Error('Set MONGODB_URI in backend/.env or in the environment');
    }
    await connectDB();
    await Onboarding.createIndexes();
    await require('./models/superAdmin').createIndexes();
    await require('./models/telecaller').createIndexes();
    await require('./models/lead').createIndexes();
    await require('./models/emailNotification').createIndexes();
    await require('./models/pushEvent').createIndexes();
    startEmailNotifications();
    startPushNotifications();

    const { issues } = checkoutConfig();
    if (issues.length) console.warn('Razorpay checkout unavailable in backend/.env or the environment:', issues.join(', '));

    const server = app.listen(port, host, () => {
        console.log(`Onboarding API listening on http://${host === '127.0.0.1' ? 'localhost' : host}:${server.address().port}`);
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

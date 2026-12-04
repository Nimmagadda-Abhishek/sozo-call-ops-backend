const Onboarding = require('../models/onboarding');

const requiredFields = ['name', 'mobile', 'email', 'businessName'];
const optionalFields = ['plan', 'billing'];
const invalidDetails = {
    error: 'Provide a valid full name, mobile number, work email and business name. If selecting a plan, include a valid billing period.',
};

function readDetails(input) {
    const details = {};

    for (const field of requiredFields) {
        if (typeof input?.[field] !== 'string') {
            return;
        }
        details[field] = input[field];
    }
    for (const field of optionalFields) {
        if (input[field] === undefined) continue;
        if (typeof input[field] !== 'string') {
            return;
        }
        details[field] = input[field].trim();
    }
    return details;
}

async function submitOnboarding(req, res) {
    const details = readDetails(req.body);
    if (!details) return res.status(422).json(invalidDetails);
    try {
        const { businessId } = await Onboarding.register(details);
        return res.status(201).json({ saved: true, businessId });
    } catch (error) {
        if (error.code === 'BUSINESS_ID_EXHAUSTED') return res.status(409).json({ error: error.message });
        if (error.name === 'ValidationError') {
            return res.status(422).json(invalidDetails);
        }
        console.error('Could not save onboarding request', error.code ?? error.name);
        return res.status(500).json({ error: 'Could not save request' });
    }
}

module.exports = { submitOnboarding, readDetails };

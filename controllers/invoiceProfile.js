const InvoiceProfile = require('../models/invoiceProfile');
const { billingAddress, profile } = require('../services/billing');

async function getProfile(req, res) {
    res.json(await profile() ?? {});
}

async function saveProfile(req, res) {
    const input = req.body ?? {};
    const fields = { companyName: 120, email: 254, taxId: 40, note: 240 };
    const values = {};
    for (const [key, max] of Object.entries(fields)) {
        const value = input[key] ?? '';
        if (typeof value !== 'string' || value.length > max) return res.status(422).json({ error: 'Check the company details.' });
        values[key] = value.trim();
    }
    values.address = billingAddress(input.address);
    if (!values.companyName || !values.address || !/^\S+@\S+\.\S+$/.test(values.email)) {
        return res.status(422).json({ error: 'Enter a company name, invoice email, and full address.' });
    }
    for (const key of ['logo', 'signature']) {
        const value = input[key] ?? '';
        if (typeof value !== 'string' || value.length > 350000 ||
            (value && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value))) {
            return res.status(422).json({ error: 'Use PNG or JPEG images up to 250 KB each.' });
        }
        values[key] = value;
    }
    await InvoiceProfile.updateOne({ _id: 'issuer' }, { $set: values }, { upsert: true });
    res.json(values);
}

module.exports = { getProfile, saveProfile };

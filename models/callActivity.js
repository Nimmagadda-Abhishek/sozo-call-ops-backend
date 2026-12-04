const mongoose = require('mongoose');
const schema = mongoose.Schema({
    businessId: { type: String, required: true },
    telecallerId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Telecaller' },
    leadId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Lead' },
    outcome: { type: String, enum: ['interested', 'not-interested', 'call-again', 'other'], required: true },
}, { timestamps: true });
schema.index({ businessId: 1, telecallerId: 1, createdAt: -1 });
schema.index({ businessId: 1, createdAt: -1 });
module.exports = mongoose.model('CallActivity', schema);

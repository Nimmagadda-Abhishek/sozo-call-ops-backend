const mongoose = require('mongoose');

const schema = mongoose.Schema({
    businessId: { type: String, required: true, immutable: true },
    telecallerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Telecaller', required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    mobile: { type: String, required: true, trim: true, maxlength: 24 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    status: { type: String, enum: ['pending', 'converted'], default: 'pending' },
    followUpAt: Date,
    followUpNote: String,
    followUpDone: Boolean,
    followUpPriority: { type: String, enum: ['low', 'medium', 'high'] },
    mobileStatus: String,
    lastOutcome: String,
    lastContactedAt: Date,
    source: String,
    leadType: String,
    country: String,
    course: String,
    intake: String,
    budget: String,
    interestedLevel: String,
    percentage: String,
    consentRecording: Boolean,
}, { timestamps: true });

schema.index({ businessId: 1, telecallerId: 1, createdAt: -1 });
schema.index({ businessId: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model('Lead', schema);

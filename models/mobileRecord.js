const mongoose = require('mongoose');
const schema = mongoose.Schema({
    businessId: { type: String, required: true },
    telecallerId: { type: mongoose.Schema.Types.ObjectId, required: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: ['note', 'recording'], required: true },
    text: String,
    mime: String,
    fileName: String,
    file: { type: Buffer, select: false },
    durationSec: Number,
}, { timestamps: true });
schema.index({ businessId: 1, telecallerId: 1, kind: 1, createdAt: -1 });
module.exports = mongoose.model('MobileRecord', schema);

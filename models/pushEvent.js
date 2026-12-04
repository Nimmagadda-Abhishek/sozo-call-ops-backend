const mongoose = require('mongoose');
const schema = mongoose.Schema({
    _id: String,
    businessId: { type: String, required: true },
    telecallerId: { type: mongoose.Schema.Types.ObjectId, required: true },
    leadId: mongoose.Schema.Types.ObjectId,
    kind: { type: String, enum: ['assigned', 'updated', 'follow-up-scheduled', 'follow-up-due', 'follow-up-completed'], required: true },
    count: Number,
    scheduledAt: Date,
    nextAttemptAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    finishedAt: Date,
});
schema.index({ nextAttemptAt: 1 });
schema.index({ finishedAt: 1 }, { expireAfterSeconds: 7 * 86400 });
module.exports = mongoose.model('PushEvent', schema);

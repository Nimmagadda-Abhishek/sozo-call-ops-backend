const mongoose = require('mongoose');

const schema = mongoose.Schema({
    _id: String,
    to: { type: String, required: true },
    subject: { type: String, required: true },
    text: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, required: true },
    sentAt: Date,
    lastError: String,
}, { timestamps: true });

schema.index({ nextAttemptAt: 1 }, { partialFilterExpression: { sentAt: { $eq: null } } });

module.exports = mongoose.model('EmailNotification', schema);

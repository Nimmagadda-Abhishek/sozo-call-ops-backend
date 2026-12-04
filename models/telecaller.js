const mongoose = require('mongoose');

const schema = mongoose.Schema({
    businessId: { type: String, required: true, immutable: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    mobile: { type: String, trim: true },
    dailyCallTarget: { type: Number, min: 1, max: 1000 },
    loginId: { type: String, unique: true, sparse: true, immutable: true },
    passwordHash: { type: String, select: false },
    sessionHash: { type: String, unique: true, sparse: true, select: false },
    sessionExpires: Date,
    mobileAccessHash: { type: String, unique: true, sparse: true, select: false },
    mobileAccessExpires: Date,
    mobileRefreshHash: { type: String, unique: true, sparse: true, select: false },
    mobileRefreshExpires: Date,
    pushToken: { type: String, unique: true, sparse: true, select: false },
    resetCodeHash: { type: String, select: false },
    resetExpires: Date,
    resetAttempts: Number,
    lastHeartbeatAt: Date,
    lastHeartbeatMetadata: mongoose.Schema.Types.Mixed,
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, match: /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/ },
}, { timestamps: true });

schema.index({ businessId: 1, email: 1 }, { unique: true });
schema.index({ email: 1 });

module.exports = mongoose.model('Telecaller', schema);

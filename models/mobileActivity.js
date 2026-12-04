const mongoose = require('mongoose');
const schema = mongoose.Schema({
    businessId: { type: String, required: true },
    telecallerId: { type: mongoose.Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: ['task', 'log'], required: true },
    action: { type: String, required: true },
    module: String,
    metadata: mongoose.Schema.Types.Mixed,
    productivityScore: Number,
    endedAt: Date,
    endMetadata: mongoose.Schema.Types.Mixed,
}, { timestamps: true });
schema.index({ businessId: 1, telecallerId: 1, createdAt: -1 });
module.exports = mongoose.model('MobileActivity', schema);

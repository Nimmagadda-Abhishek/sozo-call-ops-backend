const mongoose = require('mongoose');

const schema = mongoose.Schema({
    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 254,
        match: /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/,
    },
    passwordHash: { type: String, required: true, select: false },
}, { timestamps: true });

schema.index({ email: 1 }, { unique: true });

module.exports = mongoose.model('SuperAdmin', schema);

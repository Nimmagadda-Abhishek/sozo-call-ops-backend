const mongoose = require('mongoose');

module.exports = mongoose.model('InvoiceProfile', new mongoose.Schema({
    _id: String,
    companyName: String,
    address: String,
    email: String,
    taxId: String,
    note: String,
    logo: String,
    signature: String,
}));

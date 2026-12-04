const nodemailer = require('nodemailer');

function createMailer() {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE } = process.env;
    const port = Number(SMTP_PORT || 587);
    if (!SMTP_HOST?.trim() || !SMTP_FROM?.trim() || !Number.isInteger(port) || port < 1 || port > 65535 ||
        Boolean(SMTP_USER) !== Boolean(SMTP_PASS) ||
        (SMTP_SECURE !== undefined && !['true', 'false'].includes(SMTP_SECURE))) return;
    const secure = SMTP_SECURE === undefined ? port === 465 : SMTP_SECURE === 'true';
    return nodemailer.createTransport({
        host: SMTP_HOST.trim(), port, secure, requireTLS: !secure,
        auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    }, { from: { name: 'SOZO CallOps', address: SMTP_FROM.trim() } });
}

if (require.main === module) {
    const path = require('node:path');
    require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
    const mailer = createMailer();
    if (!mailer) {
        console.error('Set SMTP_HOST, SMTP_FROM, and any required SMTP authentication settings.');
        process.exitCode = 1;
    } else {
        mailer.verify().then(() => console.log('SMTP connection verified. No email was sent.'))
            .catch((error) => {
                console.error('SMTP verification failed:', error.code ?? error.name);
                process.exitCode = 1;
            });
    }
}

module.exports = { createMailer };

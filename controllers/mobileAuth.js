const { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } = require('node:crypto');
const Telecaller = require('../models/telecaller');
const { matches, passwordHash } = require('../config/password');
const { createMailer } = require('../config/mailer');

const digest = (value) => createHash('sha256').update(value).digest('hex');
const makeToken = () => randomBytes(32).toString('hex');
const tokenPattern = /^[a-f0-9]{64}$/;
const minute = 60000;
const sessionFields = {
    mobileAccessHash: 1, mobileAccessExpires: 1, mobileRefreshHash: 1, mobileRefreshExpires: 1, pushToken: 1,
};
const resetFields = { resetCodeHash: 1, resetExpires: 1, resetAttempts: 1 };
const invalid = { error: 'Invalid sign-in credentials.' };
const badCode = { error: 'The code is invalid or expired.' };
const validPassword = (value) => typeof value === 'string' && value.length >= 12 && value.length <= 128 && value.trim().length >= 12;

async function findAccount(identifier, projection) {
    if (typeof identifier !== 'string' || identifier.length > 254 || !identifier.trim()) return;
    const value = identifier.trim();
    const filter = value.includes('@') ? { email: value.toLowerCase() } : { loginId: value.toUpperCase() };
    const accounts = await Telecaller.find({ ...filter, passwordHash: { $exists: true } }).select(projection).limit(2);
    return accounts.length === 1 ? accounts[0] : undefined;
}

async function issueTokens(filter, clearPush) {
    const accessToken = makeToken();
    const refreshToken = makeToken();
    const caller = await Telecaller.findOneAndUpdate(filter, {
        $set: {
            mobileAccessHash: digest(accessToken), mobileAccessExpires: new Date(Date.now() + 480 * minute),
            mobileRefreshHash: digest(refreshToken), mobileRefreshExpires: new Date(Date.now() + 30 * 1440 * minute),
        },
        ...(clearPush ? { $unset: { pushToken: 1 } } : {}),
    }, { returnDocument: 'after' });
    if (!caller) return;
    return { accessToken, refreshToken, user: {
        id: String(caller._id), gxId: caller.loginId, name: caller.name, email: caller.email, phone: caller.mobile,
        businessId: caller.businessId, role: 'TELECALLER',
    } };
}

async function login(req, res) {
    const { identifier, password } = req.body ?? {};
    if (typeof password !== 'string' || !password || password.length > 128) return res.status(401).json(invalid);
    const caller = await findAccount(identifier, '+passwordHash');
    if (!caller || !await matches(password, caller.passwordHash)) return res.status(401).json(invalid);
    const session = await issueTokens({ _id: caller._id, passwordHash: caller.passwordHash }, true);
    return session ? res.json({ success: true, data: session }) : res.status(401).json(invalid);
}

async function refresh(req, res) {
    const token = req.body?.refreshToken;
    const session = typeof token === 'string' && tokenPattern.test(token)
        ? await issueTokens({ mobileRefreshHash: digest(token), mobileRefreshExpires: { $gt: new Date() } }, false) : undefined;
    return session ? res.json({ success: true, data: session }) : res.status(401).json({ error: 'Sign in again.' });
}

async function requireMobile(req, res, next) {
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(req.get('Authorization') ?? '')?.[1];
    if (token) {
        req.mobileHash = digest(token);
        req.caller = await Telecaller.findOne({ mobileAccessHash: req.mobileHash, mobileAccessExpires: { $gt: new Date() } });
    }
    if (!req.caller) return res.status(401).json({ error: 'Sign in as a telecaller.' });
    next();
}

const sessionFilter = (req) => ({ _id: req.caller._id, mobileAccessHash: req.mobileHash });

async function logout(req, res) {
    if (req.body?.userId && ![String(req.caller._id), req.caller.loginId].includes(req.body.userId)) {
        return res.status(403).json({ error: 'You can only end your own sessions.' });
    }
    const browser = req.path === '/auth/force-logout' ? { sessionHash: 1, sessionExpires: 1 } : {};
    await Telecaller.updateOne(sessionFilter(req), { $unset: { ...sessionFields, ...browser } });
    res.sendStatus(204);
}

async function changePassword(req, res) {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || currentPassword.length > 128 ||
        !validPassword(newPassword) || currentPassword === newPassword) {
        return res.status(422).json({ error: 'Choose a different password with 12 to 128 characters.' });
    }
    const caller = await Telecaller.findOne(sessionFilter(req)).select('+passwordHash');
    if (!caller || !await matches(currentPassword, caller.passwordHash)) return res.status(401).json(invalid);
    const update = await Telecaller.updateOne({ ...sessionFilter(req), passwordHash: caller.passwordHash }, {
        $set: { passwordHash: await passwordHash(newPassword) }, $unset: { ...resetFields, sessionHash: 1, sessionExpires: 1 },
    });
    return update.matchedCount ? res.sendStatus(204) : res.status(409).json({ error: 'Sign in again and retry.' });
}

function codeHash(id, otp) {
    return createHmac('sha256', process.env.MOBILE_SIGNING_SECRET).update('reset:' + id + ':' + otp).digest('hex');
}

async function forgotPassword(req, res) {
    const mailer = createMailer();
    if (!mailer || (process.env.MOBILE_SIGNING_SECRET?.length ?? 0) < 32) {
        return res.status(503).json({ error: 'Password recovery is unavailable.' });
    }
    const caller = await findAccount(req.body?.identifier, '_id email');
    if (caller) {
        const otp = String(randomInt(100000, 1000000));
        const hash = codeHash(caller._id, otp);
        const result = await Telecaller.updateOne({ _id: caller._id,
            $or: [{ resetExpires: { $exists: false } }, { resetExpires: { $lte: new Date(Date.now() + 9 * minute) } }],
        }, { $set: { resetCodeHash: hash, resetExpires: new Date(Date.now() + 10 * minute), resetAttempts: 0 } });
        if (result.modifiedCount) {
            try {
                await mailer.sendMail({ to: caller.email, subject: 'SOZO CallOps password reset', text: 'Your password reset code is ' + otp + '. It expires in 10 minutes.' });
            } catch (error) {
                await Telecaller.updateOne({ _id: caller._id, resetCodeHash: hash }, { $unset: resetFields });
                console.error('Could not send password recovery email', error.code ?? error.name);
            }
        }
    }
    res.json({ success: true });
}

async function checkCode(req) {
    const { identifier, otp } = req.body ?? {};
    if ((process.env.MOBILE_SIGNING_SECRET?.length ?? 0) < 32 || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) return;
    const account = await findAccount(identifier, '_id');
    if (!account) return;
    const caller = await Telecaller.findOneAndUpdate({
        _id: account._id, resetExpires: { $gt: new Date() }, resetAttempts: { $lt: 5 },
    }, { $inc: { resetAttempts: 1 } }, { returnDocument: 'after' }).select('+resetCodeHash');
    if (caller?.resetCodeHash && timingSafeEqual(Buffer.from(caller.resetCodeHash), Buffer.from(codeHash(caller._id, otp)))) return caller;
}

async function verifyOtp(req, res) {
    if (!await checkCode(req)) return res.status(400).json(badCode);
    res.json({ verified: true });
}

async function resetPassword(req, res) {
    const { newPassword } = req.body ?? {};
    if (!validPassword(newPassword)) return res.status(422).json({ error: 'Choose a password with 12 to 128 characters.' });
    const caller = await checkCode(req);
    if (!caller) return res.status(400).json(badCode);
    const result = await Telecaller.updateOne({
        _id: caller._id, resetCodeHash: caller.resetCodeHash, resetExpires: { $gt: new Date() },
    }, { $set: { passwordHash: await passwordHash(newPassword) },
        $unset: { ...sessionFields, ...resetFields, sessionHash: 1, sessionExpires: 1 } });
    return result.matchedCount ? res.sendStatus(204) : res.status(400).json(badCode);
}

async function registerPush(req, res) {
    const { token } = req.body ?? {};
    if (typeof token !== 'string' || token.length < 16 || token.length > 4096 ||
        !/^[a-zA-Z0-9:_-]+$/.test(token)) return res.status(422).json({ error: 'Provide an Android FCM registration token.' });
    await Telecaller.updateOne({ pushToken: token, _id: { $ne: req.caller._id } }, { $unset: { pushToken: 1 } });
    await Telecaller.updateOne(sessionFilter(req), { $set: { pushToken: token } });
    res.sendStatus(204);
}

async function unregisterPush(req, res) {
    await Telecaller.updateOne(sessionFilter(req), { $unset: { pushToken: 1 } });
    res.sendStatus(204);
}

module.exports = { login, refresh, requireMobile, logout, changePassword, forgotPassword, verifyOtp, resetPassword, registerPush, unregisterPush };

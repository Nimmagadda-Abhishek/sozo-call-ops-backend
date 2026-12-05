const allowedOrigins = new Set([
    'https://soz-callops.vercel.app',
    ...(process.env.CORS_ORIGINS ?? '').split(','),
    process.env.MOBILE_WEB_ORIGIN ?? '',
].map((origin) => origin.trim()).filter(Boolean));

function cors(req, res, next) {
    res.vary('Origin');
    const origin = req.get('Origin');
    if (origin && allowedOrigins.has(origin)) {
        res.set({
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Methods': 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
        });
    }

    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
}

module.exports = cors;

# Deploying the backend to Render

1. If this directory is the repository root, create a Render Blueprint from
   `render.yaml`. If the backend is a subdirectory in a larger repository,
   create a Web Service with **Root Directory** set to `backend` and configure
   the commands and health check below in the dashboard.
2. Set the build command to `npm ci`, the start command to `npm start`, and the
   health check path to `/api/health`. For dashboard-based setup, set
   `NODE_ENV` to `production`.
3. Set `MONGODB_URI` to your production MongoDB connection string in Render.
   The service will not start without it. Configure your MongoDB network access
   to allow connections from the Render service.
4. Add any optional integration variables needed by your deployment from
   `.env.example` in Render's environment settings. In particular:
   - The CORS allowlist includes `https://soz-callops.vercel.app` and supports
     credentialed requests from listed origins. Set `CORS_ORIGINS` to a
     comma-separated list of any additional exact browser origins. Browser
     requests to the super-admin API must include credentials so its
     cross-site authentication cookie is sent.
   - To create the platform administrator, run `npm run seed:super-admin` in an
     environment connected to the production database, with
     `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` set. Use a dedicated
     password between 16 and 128 characters. The script stores a password hash;
     login reads the account from MongoDB. Remove both seed variables from the
     runtime environment after seeding, and never commit them to the repository.
   - Set `FIREBASE_SERVICE_ACCOUNT_JSON` to the service account JSON if push
     notifications are enabled. Store the credential in Render, not in the
     repository or a deployed key file.
   - Set the Razorpay and SMTP variables to enable payments and email.
   - Set `MOBILE_WEB_ORIGIN` to the exact Expo web origin if it differs from
     the origins in `CORS_ORIGINS`. Native Android/iOS apps do not use browser
     CORS.
   - Set `MOBILE_API_PUBLIC_URL` to `https://<your-service>.onrender.com/api`
     to enable signed mobile media URLs. The Blueprint generates
     `MOBILE_SIGNING_SECRET`; if configuring the service manually, set it to a
     random secret of at least 32 characters. Keep it stable after deployment.
5. Deploy and verify `https://<your-service>.onrender.com/api/health` returns
   HTTP 200.

The app listens on Render's `PORT` and stores mobile media in MongoDB, so it
does not require a local persistent disk. Do not set `PORT` yourself.

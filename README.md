# PocketLink

PocketLink gives each account a private inbox for notes, links, and files. Create an account at `/phone` with a username and a password of at least 12 characters. On another device, enter your username and a six-digit code from the signed-in device. Codes expire after two minutes and browser sessions last 15 minutes.

Keep the password in your password manager. Password reset and account deletion are currently unavailable. Signing in again with your password signs out the previous control device and locks its temporary browser sessions.

The existing setup-key inbox remains available under **Use the original inbox**. New accounts use separate storage and do not need that key.

## Run locally

Use Node.js 24 and run `npm start` from this directory. Open `http://127.0.0.1:4173/phone` in a browser. The local setup key is saved in `.pocketlink/setup-key`. Enroll with that key, then use a different browser profile to open `http://127.0.0.1:4173/`. Local data persists in SQLite under `.pocketlink/`. The local server listens on loopback. To use two physical devices, use the same HTTPS deployment on both.

Run `npm test` for automated checks.

## Deploy on Vercel

1. Push this directory to the root of a GitHub repository and import the repository into Vercel. The project uses the Other preset and serves assets from `public/`.
2. In the project's Storage tab, connect an Upstash Redis database dedicated to this installation. Confirm that `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set. The integration's `KV_REST_API_URL` and `KV_REST_API_TOKEN` names also work.
3. Generate a private setup key with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Set `POCKETLINK_SETUP_KEY` in Vercel for Production. Keep the key in your password manager. Give any Preview environment its own key and database if you enable the app there.
4. Redeploy and visit `/phone` from your phone. Enroll with the setup key, generate a code, then open the deployment's home page in a separate browser and enter that code.

Codes are single-use and expire after two minutes. A browser session lasts 15 minutes. Unenrolling the phone locks all browsers. If you lose the enrolled browser, rotate the setup key in Vercel and redeploy to enroll again.

Hosted files are limited to 3 MiB each. Each public account has 4 MiB of inbox storage and up to 150 items. This installation allows up to 32 public accounts to fit the current free hosting plan. The original inbox retains its 30 MiB quota. The web upload works from a phone's file picker.


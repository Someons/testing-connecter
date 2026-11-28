# PocketLink

A personal inbox shared between one enrolled phone and temporary browser sessions. Save notes and links, transfer files, search the inbox, and lock individual browser sessions from your phone.

## Run locally

Use Node.js 24 and run `npm start` from this directory. Open `http://127.0.0.1:4173/phone` in a browser. The local setup key is saved in `.pocketlink/setup-key`. Enroll with that key, then use a different browser profile to open `http://127.0.0.1:4173/`. Local data persists in SQLite under `.pocketlink/`. The local server listens on loopback. To use two physical devices, use the same HTTPS deployment on both.

Run `npm test` for automated checks.

## Deploy on Vercel

1. Push this directory to the root of a GitHub repository and import the repository into Vercel. The project uses the Other preset and serves assets from `public/`.
2. In the project's Storage tab, connect an Upstash Redis database dedicated to this installation. Confirm that `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set. The integration's `KV_REST_API_URL` and `KV_REST_API_TOKEN` names also work.
3. Generate a private setup key with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Set `POCKETLINK_SETUP_KEY` in Vercel for Production. Keep the key in your password manager. Give any Preview environment its own key and database if you enable the app there.
4. Redeploy and visit `/phone` from your phone. Enroll with the setup key, generate a code, then open the deployment's home page in a separate browser and enter that code.

Codes are single-use and expire after two minutes. A browser session lasts 15 minutes. Unenrolling the phone locks all browsers. If you lose the enrolled browser, rotate the setup key in Vercel and redeploy to enroll again.

Hosted files are limited to 3 MiB each. The inbox holds up to 150 items and 30 MiB total. The web upload works from a phone's file picker. This release uses browser uploads and does not register an Android share target.


# Run and host your own copy

[Back to README](../README.md)

## Run locally

Requires Node.js 24+.

```sh
npm ci
cp .env.example .env
npm run dev
```

Add the public Google configuration below to `.env` for Sheet access. PDF/JPG generation also works without Google. Use `npm run build` to create `dist/`, and `npm run preview` to preview it.

For Google testing, use `http://localhost:4321` and add that exact address to the Web OAuth client's **Authorized JavaScript origins**, keeping existing origins. `127.0.0.1` is a separate origin. Put local public values in ignored `.env.local`; never add a client secret or access token. See [Google Sheets workflow acceptance](google-sheets-workflow-test.md) for the test sequence and expected P&L totals.

## Google setup for your own copy

A fork needs credentials authorised for its website. In one Google Cloud project:

1. Enable **Google Sheets API**, **Google Drive API** and **Google Picker API**.
2. Create a **Web application** OAuth client. Add your **Authorized JavaScript origin**, e.g. `https://YOUR_USERNAME.github.io` (no repository path). This browser flow needs no client secret or redirect endpoint.
3. Configure consent for `openid`, `email` and `https://www.googleapis.com/auth/drive.file`. In Testing, add your test users; review Google's production requirements before opening sign-in to everyone.
4. Create a browser API key restricted to **Google Picker API** and **Google Drive API**. Allow website referrers `https://YOUR_USERNAME.github.io/*` and `https://docs.google.com/*` for Picker. Add `http://localhost:4321` as an OAuth origin and `http://localhost:4321/*` as a key referrer only for development.
5. Set these locally in `.env`, or as GitHub repository **Variables**:

| Variable | Value |
| --- | --- |
| `PUBLIC_GOOGLE_CLIENT_ID` | Web OAuth client ID |
| `PUBLIC_GOOGLE_API_KEY` | Restricted browser API key |
| `PUBLIC_GOOGLE_APP_ID` | Numeric Google Cloud project number |

These are public build configuration. Never commit client secrets, service-account credentials, access/refresh tokens or real records. The API key alone cannot access records; Google grants each user access to files they choose or create through the app.

References: [Google browser authentication](https://developers.google.com/identity/oauth2/web/guides/use-token-model), [per-file permissions](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker-sample).

## Hosting

Serve `dist/` on an HTTPS static host. For the included GitHub Pages workflow:

1. Set **Settings → Pages → Source** to **GitHub Actions**.
2. Add the Google Variables above and set `PAGES_ENABLED` to `true`.
3. Run **Build and deploy** from Actions. Later pushes to `main` deploy automatically.

The default address is `https://OWNER.github.io/REPOSITORY/`. Override `PUBLIC_SITE_URL` and `PUBLIC_BASE_PATH` for other hosting; use `/` as the base for a root/custom domain.

## Source guide

`src/components/` holds the views; `invoice-client.mjs` coordinates them. `invoice.mjs` handles validation, totals and messages; `invoice-sheets.mjs` handles Google/workbooks; `invoice-storage.mjs` handles draft storage. `business.mjs` contains stock, confirmation and P&L rules; `business-client.mjs` connects their UI; `business-storage.mjs` persists separate books. `invoice-export.mjs` shares PDF/JPG rendering, with app styles in `src/styles/invoice.css`. Run `npm test` and `npm run build` to verify changes.

[MIT license](../LICENSE). Dependencies retain their own licenses.

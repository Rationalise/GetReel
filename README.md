# GetReel

A responsive website for saving public videos from Instagram, Facebook, YouTube, and TikTok. Add links to a sequential download queue, choose light or dark mode, and use the reserved ad placement.

## Run locally

Requirements: Node.js 22+. `npm install` downloads the matching official [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) executable and verifies it against the project's published SHA-256 checksums. The binary is stored in `bin/` and is ignored by Git. If the download is unavailable for your platform, install yt-dlp separately and make it available on your PATH.

```sh
npm start
```

Open http://127.0.0.1:3000. To listen on a different interface or port, set `HOST` and `PORT`. To use a custom yt-dlp location, set `YTDLP_PATH`. On Render, use a Node Web Service with build command `npm install` and start command `npm start`; the install step fetches the Linux binary automatically. YouTube extraction uses Node 22+ as yt-dlp's JavaScript runtime.

On Windows, `.\start-windows.ps1` locates yt-dlp, makes WinGet-installed Deno and FFmpeg available to it, and creates a temporary CA bundle from Windows' trusted root certificates for SSL verification.

For every Instagram download, GetReel uses the account signed in through its persistent local browser profile. To sign in on the server machine, open `http://127.0.0.1:3000/api/instagram/login` in a browser there and complete login in the opened window; the profile is stored in `data/instagram-browser/`. The session cookies are written to a temporary file for yt-dlp to handle Instagram's segmented video streams, then removed after the download. This sign-in endpoint is available only from the local server, so authenticate the profile locally before making it available to visitors. Restrict access and add rate limiting before exposing the service publicly, since all Instagram requests use this shared server account.

### Use a signed-in Instagram account on Render

Render cannot open the local sign-in browser. To use the local GetReel session on Render, stop the local server and export the profile to a file outside the repository:

```powershell
$cookiePath = Join-Path $env:USERPROFILE 'Downloads\instagram-cookies.txt'
node .\scripts\export-instagram-cookies.js $cookiePath
```

In the Render Dashboard, open the service's **Environment** page and add a **Secret File** named `instagram-cookies.txt`. Paste the exported file contents there, then add the environment variable `INSTAGRAM_COOKIES_FILE` with value `/etc/secrets/instagram-cookies.txt`. Save and redeploy. The server reads this secret file for Instagram downloads; it does not need a browser GUI on Render.

The exported file is an active login credential: never commit it, paste it into chat, or store it in the repository. Delete the local export after uploading it. Instagram may expire the session; export and upload a replacement if downloads stop authenticating. Requests to the public Render site will use this shared account, so add access controls and rate limits before enabling this for general visitors. See Render's [secret file documentation](https://render.com/docs/configure-environment-variables#secret-files).

### Use a signed-in YouTube account on Render

YouTube may challenge downloads from Render's server IP with “Sign in to confirm you're not a bot.” YouTube rotates account cookies when a signed-in tab is reopened, so do **not** export them with yt-dlp's `--cookies-from-browser` option. Instead, follow yt-dlp's [YouTube cookie export guidance](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies):

1. Install the Firefox [`cookies.txt` add-on](https://addons.mozilla.org/en-US/firefox/addon/cookies-txt/) and allow it to run in private windows.
2. Open one Firefox Private Window, sign in to YouTube, and in the same tab navigate to `https://www.youtube.com/robots.txt`.
3. Use the add-on to export only the `youtube.com` cookies to `youtube-cookies.txt` outside the repository.
4. Close that Private Window immediately after exporting, and do not reopen that YouTube session.

In Render → **Environment**, add a separate Secret File named `youtube-cookies.txt` with the exported file contents. Add the environment variable `YOUTUBE_COOKIES_FILE` with value `/etc/secrets/youtube-cookies.txt`, save, and redeploy. Keep it separate from the Instagram Secret File.

YouTube cookies are active account credentials. Never commit or share the file; delete your local export after uploading it. Cookies can expire and need to be replaced. All visitors' YouTube downloads will use this shared account, so restrict access and add rate limits before making the service public. See Render's [secret file documentation](https://render.com/docs/configure-environment-variables#secret-files).

### Test all supported video sites

The owner-only test page at `/admin/video-tests` runs the five current sample links sequentially and displays a status and failure reason for each. On browsers that support the File System Access API, choose a save folder to stream videos directly into it and overwrite matching filenames; otherwise downloads use the browser’s normal download behavior, which may ask permission for multiple files and does not let the site replace existing files. It uses the existing `ADS_ADMIN_PASSWORD` for Basic Authentication; set a strong unique value in Render → **Environment** if it is not already configured. Open `https://YOUR_DOMAIN/admin/video-tests` from any device, enter a username and the admin password when prompted, optionally choose a save folder, then choose **Test and download all 5**.

The server streams the video directly to the browser and does not retain it. The page shows yt-dlp's live download percentage, speed, and ETA. Downloads use the video title as the filename and go to the browser's configured download location; to avoid a save-location prompt, set Downloads as the browser's default folder and turn off its “ask where to save” option. A website cannot override the browser's download-location preference. Fragmented video formats use up to 16 concurrent fragment downloads with a larger transfer buffer for improved throughput; the platform or network may still limit speed. It accepts Instagram post/Reel URLs, Facebook Reel/video URLs (including `fb.watch` links), YouTube watch/Shorts/live/short URLs, and TikTok video/share URLs. Private Instagram posts are not supported; for public posts that require age verification, downloads work only when the signed-in account is allowed to view them. These platforms may change access behavior, and the downloader may need updates as a result.

## Before launch

- Confirm that your use complies with each platform’s terms and relevant copyright rules. Users should only download content they own or have permission to save.
- Add rate limiting, abuse controls, deployment logging, and an operational policy before exposing the endpoint publicly.
- Replace the reserved ad-space placeholder with an approved ad provider and its consent/privacy requirements when monetizing.
- Add real contact and privacy policy pages before collecting analytics or serving ads.

This project is not affiliated with Instagram or Meta.

## Advertiser bookings and Stripe

The `/advertise` page supports a 7-day or 30-day booking, an HTTPS destination URL, and one JPG/PNG/WebP image (up to 8 MB). The recommended desktop creative size is 970 × 90 px; the mobile slot scales to the screen width and is 64 px tall. Selecting an image generates a private, local homepage mockup with the creative in the ad slot; it is not uploaded until the booking is submitted. The image is signature-checked and kept outside the public directory until the booking is paid and approved. Stripe Checkout takes payment; signed webhooks record payment state. Advertisers receive a private status link showing payment, review, campaign dates, image-load impressions, tracked clicks, and CTR. Reported views count image loads, not unique people or independently verified viewability. The ad is not published until an admin approves it at `/admin/ads`; rejecting a paid creative creates a Stripe refund. Approved ads rotate in the labeled top slot. The campaign clock starts on approval, and the listed booking term is the time in the rotation, not an impression guarantee.

Stripe Checkout is a separate Stripe-hosted page, not part of the ad preview. Once payments are configured, complete the booking form and select **Continue to secure payment** to open Checkout in the same tab. If the button says checkout is unavailable, configure the required environment variables below and turn off temporary test-booking mode.

Set `ADS_MAINPAGE_ENABLED=false` in the server environment to hide the ad slot and stop serving live ads on the main page. The default is enabled. This does not disable advertiser checkout; private tokenized upload previews remain available for testing.

### Free visit and click analytics

The site has optional Google Analytics 4 tracking. Create a free GA4 property and web data stream for your site, then set `GA_MEASUREMENT_ID` in Render to the stream's `G-...` measurement ID and redeploy. Page views are recorded without query strings or referrers; the site also records `download_click` after a valid link is submitted and `advertise_click` when the Advertise link is clicked. These clicks indicate user intent, not a successfully completed download or booking. Leave the variable unset to keep analytics disabled. View visits in GA4 Reports and recent page views/events in Realtime; custom events can take time to appear in standard reports.

Google Analytics is a third-party service and may use cookies or process visitor data. Add an accurate privacy notice and any consent controls required for your audience before enabling it. This integration does not send the submitted video URL to GA4.

### Optional footer visit counter

The homepage can show a public GA4 total-users count in the footer. This uses the same GA4 property as website analytics, but requires the [Google Analytics Data API](https://developers.google.com/analytics/devguides/reporting/data/v1) and a Google Cloud service account:

1. In Google Cloud Console, enable **Google Analytics Data API** and create a service account with a JSON key.
2. In GA4, open **Admin → Property access management** and add the service account's `client_email` as a **Viewer**.
3. In Render → **Environment**, set `GA4_PROPERTY_ID` to the numeric GA4 Property ID (not the `G-...` Measurement ID), `GA4_SERVICE_ACCOUNT_EMAIL` to `client_email`, and `GA4_SERVICE_ACCOUNT_PRIVATE_KEY` to `private_key` from the JSON file.

Keep the private key only in Render; never expose or commit it. The displayed value is GA4's estimated all-time users, cached for 15 minutes, and may lag behind Realtime. The counter stays hidden until all three settings are valid.

### Supabase storage on Render

The app stores booking records and creative files in the local filesystem by default (`data/ad-orders`). Render's filesystem is ephemeral, so configure Supabase Storage to retain both across deploys and restarts:

1. Create a **private** Supabase Storage bucket, for example `ad-creatives`.
2. In Render → **Environment**, set `SUPABASE_URL` to the Supabase Project URL, `SUPABASE_SERVICE_ROLE_KEY` to a server-side service-role/secret key, and `SUPABASE_STORAGE_BUCKET` to the exact bucket name.
3. Keep the service-role key only in Render's environment; never put it in browser code or commit it. Deploy the app after setting all three variables.
4. Open `/admin/ads` and use **View uploaded creative** to review uploads. The private bucket keeps creatives behind the server's admin check; active ads are served through the app.

The app writes order JSON objects under `orders/` and creative files under `creatives/` in that bucket; no database table or public bucket access is required. All three Supabase settings must be present together. On Render, checkout stays disabled until Supabase storage is configured, preventing paid bookings from being saved only to the ephemeral filesystem. Local development continues to use `AD_ORDER_DIR` unless all Supabase settings are configured.

Supabase Free currently includes 1 GB of file storage and 5 GB of egress; free projects may pause after a week without activity. Check the [current quotas](https://supabase.com/pricing). Existing local/ephemeral files are not migrated automatically; save anything you need before switching.

For a temporary upload check without payment, set `ADS_ENABLE_TEST_BOOKINGS=true` in Render. This setting takes precedence over checkout while enabled, requires Supabase storage and the admin password, and is suitable only for testing. These test records are marked `upload_test`, cannot be approved or served as ads, and take no payment. After upload, the browser opens the homepage with a private preview token; the slot is labeled **PREVIEW · NOT LIVE**, is not clickable, and does not count impressions. Remove this variable after testing to restore regular checkout behavior.

Stripe Checkout remains disabled until all of these are configured. For payment-flow testing, use Stripe test-mode keys and webhook secret, set test prices, and keep `ADS_ENABLE_TEST_BOOKINGS` unset or false; that separate flag enables no-payment uploads and bypasses Stripe:

- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (use test-mode values for initial setup)
- `PUBLIC_BASE_URL` set to the site's public HTTPS origin
- `ADS_ADMIN_PASSWORD` set to a long unique password
- `ADS_PRICE_7DAY_CENTS` and `ADS_PRICE_30DAY_CENTS` set to the agreed amounts in the currency's minor unit
- `ADS_CURRENCY` set to the matching three-letter currency (defaults to `USD`)

Copy `.env.example` to `.env`, replace the placeholders, and restart the server. The app reads `.env` at startup; real secret values must remain local and out of source control.

Configure Stripe to send `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, and `refund.updated` to `https://YOUR_DOMAIN/api/stripe/webhook`. Set `STRIPE_WEBHOOK_SECRET` to that endpoint's signing secret. Use Stripe test-mode credentials and test prices before accepting live payments. Never commit secret keys.

The current order store uses JSON files in local development and private Supabase Storage objects when configured. Before public launch, add retention/deletion controls, email status notifications, rate limits, and operational monitoring. Image-load counts are basic server-side counters, not viewability or third-party-audited ad metrics.

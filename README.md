# GetReel

A responsive starter website for saving public videos from Instagram, Facebook, YouTube, and TikTok. It includes a one field paste flow, a simple download endpoint, and a reserved ad placement.

## Run locally

Requirements: Node.js 22+. `npm install` downloads the matching official [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) executable and verifies it against the project's published SHA-256 checksums. The binary is stored in `bin/` and is ignored by Git. If the download is unavailable for your platform, install yt-dlp separately and make it available on your PATH.

```sh
npm start
```

Open http://127.0.0.1:3000. To listen on a different interface or port, set `HOST` and `PORT`. To use a custom yt-dlp location, set `YTDLP_PATH`. On Render, use a Node Web Service with build command `npm install` and start command `npm start`; the install step fetches the Linux binary automatically. YouTube extraction uses Node 22+ as yt-dlp's JavaScript runtime.

On Windows, `.\start-windows.ps1` locates yt-dlp, makes WinGet-installed Deno and FFmpeg available to it, and creates a temporary CA bundle from Windows' trusted root certificates for SSL verification.

For Instagram downloads, GetReel uses its own persistent local browser profile, opened by clicking **Sign in to Instagram for restricted reels**. Sign in there, then the downloader reuses that session; the profile is stored in `data/instagram-browser/`. For yt-dlp to handle Instagram's segmented video streams, the session cookies are written to a temporary file and removed after the download. Optionally, set `INSTAGRAM_COOKIES_FROM_BROWSER` to a yt-dlp-supported browser/profile (for example `firefox` or `chrome:Profile 1`) to try that browser's cookies. This is off by default because Windows Chrome may prevent yt-dlp from decrypting its cookies. Browser-cookie access and the sign-in window are disabled when the server listens on a non-loopback host.

The server streams the video directly to the browser and does not retain it. The page shows yt-dlp's live download percentage, speed, and ETA. Downloads start in the browser's default download flow and use the video title as the filename. Fragmented video formats use up to eight concurrent fragment downloads. It accepts Instagram post/Reel URLs, Facebook Reel/video URLs (including `fb.watch` links), YouTube watch/Shorts/live/short URLs, and TikTok video/share URLs. Private Instagram posts are not supported; for public posts that require age verification, downloads work only when the signed-in account is allowed to view them. These platforms may change access behavior, and the downloader may need updates as a result.

## Before launch

- Confirm that your use complies with each platform’s terms and relevant copyright rules. Users should only download content they own or have permission to save.
- Add rate limiting, abuse controls, deployment logging, and an operational policy before exposing the endpoint publicly.
- Replace the reserved ad-space placeholder with an approved ad provider and its consent/privacy requirements when monetizing.
- Add real contact and privacy policy pages before collecting analytics or serving ads.

This project is not affiliated with Instagram or Meta.

## Advertiser bookings and Stripe

The `/advertise` page supports a 7-day or 30-day booking, an HTTPS destination URL, and one JPG/PNG/WebP image (up to 8 MB). The image is signature-checked and kept outside the public directory until the booking is paid and approved. Stripe Checkout takes payment; signed webhooks record payment state. Advertisers receive a private status link showing payment, review, campaign dates, image-load impressions, tracked clicks, and CTR. Reported views count image loads, not unique people or independently verified viewability. The ad is not published until an admin approves it at `/admin/ads`; rejecting a paid creative creates a Stripe refund. Approved ads rotate in the labeled top slot. The campaign clock starts on approval, and the listed booking term is the time in the rotation, not an impression guarantee.

Stripe remains disabled until all of these are configured:

- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (use test-mode values for initial setup)
- `PUBLIC_BASE_URL` set to the site's public HTTPS origin
- `ADS_ADMIN_PASSWORD` set to a long unique password
- `ADS_PRICE_7DAY_CENTS` and `ADS_PRICE_30DAY_CENTS` set to the agreed amounts in the currency's minor unit
- `ADS_CURRENCY` set to the matching three-letter currency (defaults to `USD`)

Copy `.env.example` to `.env`, replace the placeholders, and restart the server. The app reads `.env` at startup; real secret values must remain local and out of source control.

Configure Stripe to send `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, and `refund.updated` to `https://YOUR_DOMAIN/api/stripe/webhook`. Set `STRIPE_WEBHOOK_SECRET` to that endpoint's signing secret. Use Stripe test-mode credentials and test prices before accepting live payments. Never commit secret keys.

The current order store is a local JSON/file prototype. Before public launch, move order records to a transactional database and creatives to private object storage, add retention/deletion controls, email status notifications, rate limits, and operational monitoring. Image-load counts are basic server-side counters, not viewability or third-party-audited ad metrics.

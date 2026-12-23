const http = require('node:http');
const { spawn } = require('node:child_process');
const { URL } = require('node:url');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { createAdStorage } = require('./lib/ad-storage');
const { formatNetscapeCookies, hasInstagramSessionCookie, hasYouTubeCookieEntries } = require('./lib/netscape-cookies');

loadLocalEnv();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const MAX_BODY = 8 * 1024;
const AD_UPLOAD_LIMIT = 8 * 1024 * 1024;
const AD_ORDER_DIR = path.resolve(process.env.AD_ORDER_DIR || path.join(__dirname, 'data', 'ad-orders'));
const adStorage = createAdStorage({
  directory: AD_ORDER_DIR,
  supabaseUrl: process.env.SUPABASE_URL,
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  bucket: process.env.SUPABASE_STORAGE_BUCKET
});
const INSTAGRAM_BROWSER_PROFILE = path.join(__dirname, 'data', 'instagram-browser');
const INSTAGRAM_COOKIES_FILE = process.env.INSTAGRAM_COOKIES_FILE || '';
const YOUTUBE_COOKIES_FILE = process.env.YOUTUBE_COOKIES_FILE || '';
let instagramLoginContext = null;
let instagramCookieQueue = Promise.resolve();
const progressStreams = new Map();
const progressResults = new Map();
const PROGRESS_RESULT_TTL_MS = 10 * 60 * 1000;
const isLocalHost = () => ['127.0.0.1', 'localhost', '::1'].includes(HOST.replace(/^\[|\]$/g, '').toLowerCase());
const isMainPageAdsEnabled = () => (process.env.ADS_MAINPAGE_ENABLED || 'true').trim().toLowerCase() !== 'false';
const ga4PropertyId = (process.env.GA4_PROPERTY_ID || '').trim();
const ga4ServiceAccountEmail = (process.env.GA4_SERVICE_ACCOUNT_EMAIL || '').trim();
const ga4ServiceAccountPrivateKey = (process.env.GA4_SERVICE_ACCOUNT_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
const visitorCounterConfigurationProvided = Boolean(ga4PropertyId || ga4ServiceAccountEmail || ga4ServiceAccountPrivateKey);
const visitorCounterConfigurationValid = /^\d+$/.test(ga4PropertyId)
  && /^[^\s@]+@[^\s@]+$/.test(ga4ServiceAccountEmail)
  && ga4ServiceAccountPrivateKey.includes('-----BEGIN PRIVATE KEY-----')
  && ga4ServiceAccountPrivateKey.includes('-----END PRIVATE KEY-----');
if (visitorCounterConfigurationProvided && !visitorCounterConfigurationValid) {
  console.error('GA4 footer counter requires a numeric GA4_PROPERTY_ID, service account email, and valid private key.');
}
const isVisitorCounterEnabled = () => visitorCounterConfigurationValid;
const GA4_VISITORS_CACHE_MS = 15 * 60 * 1000;
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GA4_DATA_API_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
let ga4AccessToken = '';
let ga4AccessTokenExpiresAt = 0;
let ga4AccessTokenRequest = null;
let ga4VisitorsCache = null;
let ga4VisitorsCacheExpiresAt = 0;
let ga4VisitorsRequest = null;
const analyticsMeasurementId = (process.env.GA_MEASUREMENT_ID || '').trim();
if (analyticsMeasurementId && !/^G-[A-Z\d]+$/i.test(analyticsMeasurementId)) {
  console.error('Ignoring invalid GA_MEASUREMENT_ID; expected a Google Analytics ID such as G-XXXXXXXXXX.');
}
const validAnalyticsMeasurementId = /^G-[A-Z\d]+$/i.test(analyticsMeasurementId) ? analyticsMeasurementId : null;
const isInstagramUrl = (value) => {
  try { return ['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(new URL(value).hostname); }
  catch { return false; }
};
const isYouTubeUrl = (value) => {
  try { return ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(new URL(value).hostname); }
  catch { return false; }
};
const validVideoUrl = (value) => {
  try {
    const url = new URL(value);
    const instagramHost = ['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(url.hostname);
    const facebookHost = ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com'].includes(url.hostname);
    const youtubeHost = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname);
    const tiktokHost = ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'].includes(url.hostname);
    if (instagramHost) return /^\/(?:reel|reels|p|tv)\/[\w-]+(?:\/|$)/.test(url.pathname);
    if (url.hostname === 'fb.watch') return /^\/[\w-]+\/?$/.test(url.pathname);
    if (facebookHost) {
      return /^\/(?:reel|reels|share\/r|videos)\/[\w.-]+\/?$/.test(url.pathname)
        || (/^\/watch\/?$/.test(url.pathname) && Boolean(url.searchParams.get('v')));
    }
    if (url.hostname === 'youtu.be') return /^\/[\w-]+\/?$/.test(url.pathname);
    if (youtubeHost) {
      return (/^\/watch\/?$/.test(url.pathname) && Boolean(url.searchParams.get('v')))
        || /^\/(?:shorts|live|embed)\/[\w-]+\/?$/.test(url.pathname);
    }
    if (url.hostname === 'vm.tiktok.com' || url.hostname === 'vt.tiktok.com') return /^\/[\w-]+\/?$/.test(url.pathname);
    if (tiktokHost) {
      return /^\/@[\w.-]+\/video\/\d+\/?$/.test(url.pathname)
        || /^\/(?:t|video)\/[\w-]+\/?$/.test(url.pathname);
    }
    return false;
  } catch { return false; }
};

const server = http.createServer((req, res) => {
  (async () => {
  const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = requestUrl.pathname;
  const adPreviewAssetMatch = pathname.match(/^\/ads\/preview\/([a-f\d-]{36})\/([A-Za-z\d_-]{43})\/creative$/i);
  if (req.method === 'GET' && adPreviewAssetMatch) return serveTestCreativePreview(res, adPreviewAssetMatch[1], adPreviewAssetMatch[2]);
  const adAssetMatch = pathname.match(/^\/ads\/([a-f\d-]{36})\/creative$/i);
  if (req.method === 'GET' && adAssetMatch) return serveApprovedCreative(res, adAssetMatch[1]);
  const adMetricMatch = pathname.match(/^\/ads\/([a-f\d-]{36})\/(impression|click)$/i);
  if (req.method === 'POST' && adMetricMatch) return handleAdMetric(res, adMetricMatch[1], adMetricMatch[2]);
  if (req.method === 'POST' && pathname === '/api/ad-orders') {
    return handleCreateAdOrder(req, res);
  }
  if (req.method === 'POST' && pathname === '/api/stripe/webhook') {
    return handleStripeWebhook(req, res);
  }
  const publicOrderMatch = pathname.match(/^\/api\/ad-orders\/([A-Za-z\d_-]{43})$/);
  if (req.method === 'GET' && publicOrderMatch) {
    const order = await readAdOrderByToken(publicOrderMatch[1]);
    if (!order) return json(res, 404, { error: 'Booking not found.' });
    return json(res, 200, publicOrderStatus(order));
  }
  if (req.method === 'GET' && pathname === '/advertise/success') {
    const file = path.join(__dirname, 'public', 'advertise-success.html');
    return sendFile(res, file, 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && pathname === '/advertise/status') {
    return sendFile(res, path.join(__dirname, 'public', 'advertise-status.html'), 'text/html; charset=utf-8');
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin/')) {
    if (!isAdminAuthorized(req)) return requireAdmin(res);
    if (req.method === 'GET' && pathname === '/admin/ads') return sendFile(res, path.join(__dirname, 'public', 'admin-ads.html'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && (pathname === '/api/admin/orders' || pathname === '/admin/api/orders')) {
      try {
        const orders = await listAdOrders();
        return json(res, 200, orders.map(({ advertiserToken, stripeSessionId, paymentIntentId, ...order }) => ({
          ...order,
          ctrPercent: order.impressions ? Number((((order.clicks || 0) / order.impressions) * 100).toFixed(2)) : 0
        })));
      } catch (error) {
        console.error('Could not load ad bookings:', error);
        const status = error.message.match(/HTTP (\d{3})/)?.[1];
        const statusText = status ? ` (storage HTTP ${status})` : '';
        return json(res, 503, { error: `Ad storage could not load bookings${statusText}. Verify storage settings and check the Render logs.` });
      }
    }
    if (req.method === 'GET' && pathname === '/admin/video-test') {
      res.writeHead(302, { Location: '/admin/video-tests', 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (req.method === 'GET' && pathname === '/admin/video-tests') return sendFile(res, path.join(__dirname, 'public', 'video-tests.html'), 'text/html; charset=utf-8');
    const creativeMatch = pathname.match(/^\/(?:api\/admin|admin\/api)\/orders\/([a-f\d-]{36})\/creative$/i);
    if (req.method === 'GET' && creativeMatch) return sendAdCreative(res, creativeMatch[1]);
    const actionMatch = pathname.match(/^\/(?:api\/admin|admin\/api)\/orders\/([a-f\d-]{36})\/(approve|reject)$/i);
    if (req.method === 'POST' && actionMatch) return handleAdminDecision(req, res, actionMatch[1], actionMatch[2]);
    return json(res, 404, { error: 'Not found.' });
  }
  if (req.method === 'GET' && pathname === '/api/config') {
    const week = getPaymentConfig('7day');
    const month = getPaymentConfig('30day');
    return json(res, 200, {
      checkoutEnabled: week.ready || month.ready,
      testBookingsEnabled: isTestBookingModeAvailable(),
      mainPageAdsEnabled: isMainPageAdsEnabled(),
      analyticsMeasurementId: validAnalyticsMeasurementId,
      visitorCounterEnabled: isVisitorCounterEnabled(),
      instagramLoginAvailable: !INSTAGRAM_COOKIES_FILE && isLocalHost(),
      currency: (process.env.ADS_CURRENCY || 'usd').toUpperCase(),
      prices: { '7day': week.ready ? week.amountCents : null, '30day': month.ready ? month.amountCents : null }
    });
  }
  if (req.method === 'GET' && pathname === '/api/visitor-count') {
    if (!isVisitorCounterEnabled()) return json(res, 503, { error: 'Visitor counter is not configured.' });
    return handleVisitorCount(res);
  }
  if (req.method === 'GET' && pathname === '/api/instagram/login') {
    if (!isLocalHost()) {
      return json(res, 403, { error: 'Instagram browser login is only available on the local server.' });
    }
    try { await openInstagramLoginBrowser(); }
    catch (error) {
      console.error('Could not open Instagram login browser:', error);
      return json(res, 503, { error: 'Could not open the Instagram sign-in window. Close any GetReel Instagram window and try again.' });
    }
    return json(res, 202, { started: true, message: 'Log in in the Instagram window, then close it when finished.' });
  }
  if (req.method === 'GET' && pathname === '/api/ads/current') {
    if (!isMainPageAdsEnabled()) return json(res, 200, { ad: null });
    const active = (await listAdOrders()).filter((order) => order.status === 'running' && new Date(order.campaignEndsAt) > new Date());
    if (!active.length) return json(res, 200, { ad: null });
    const order = active[Math.floor(Date.now() / 30000) % active.length];
    return json(res, 200, { ad: { id: order.id, imageUrl: `/ads/${order.id}/creative`, clickUrl: `/ads/${order.id}/click` } });
  }
  if (req.method === 'GET' && pathname === '/api/ads/preview') {
    const id = requestUrl.searchParams.get('id') || '';
    const token = requestUrl.searchParams.get('token') || '';
    const order = await readAdOrder(id);
    if (!order?.testUpload || !matchesAdvertiserToken(order, token)) return json(res, 404, { error: 'Ad preview not found.' });
    const imageUrl = `/ads/preview/${id}/${encodeURIComponent(token)}/creative`;
    return json(res, 200, { preview: true, ad: { id, imageUrl } });
  }
  if (req.method === 'GET' && pathname === '/api/progress') {
    const jobId = requestUrl.searchParams.get('id') || '';
    if (!/^[\da-f-]{36}$/i.test(jobId)) return json(res, 400, { error: 'Invalid progress id.' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('data: {"state":"connected"}\n\n');
    const previousResult = progressResults.get(jobId);
    if (previousResult && previousResult.expiresAt > Date.now()) {
      res.write(`data: ${JSON.stringify(previousResult.payload)}\n\n`);
      return res.end();
    }
    if (previousResult) progressResults.delete(jobId);
    if (!progressStreams.has(jobId)) progressStreams.set(jobId, new Set());
    progressStreams.get(jobId).add(res);
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 15000);
    res.on('close', () => {
      clearInterval(heartbeat);
      const clients = progressStreams.get(jobId);
      clients?.delete(res);
      if (!clients?.size) progressStreams.delete(jobId);
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/download') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY) req.destroy();
    });
    req.on('end', async () => {
      const formPost = (req.headers['content-type'] || '').includes('application/x-www-form-urlencoded');
      let videoUrl;
      let jobId = null;
      try {
        const submitted = formPost ? Object.fromEntries(new URLSearchParams(body)) : JSON.parse(body);
        videoUrl = submitted.url;
        if (typeof submitted.jobId === 'string' && /^[\da-f-]{36}$/i.test(submitted.jobId)) jobId = submitted.jobId;
      } catch { return respondError(req, res, 400, 'Please enter a valid video link.'); }
      if (typeof videoUrl !== 'string' || !validVideoUrl(videoUrl)) {
        reportProgress(jobId, { state: 'error', message: 'That link doesn’t look like a supported video URL.' });
        return respondError(req, res, 400, 'That link doesn’t look like a supported video URL.', jobId);
      }

      // Keep only the title metadata temporarily. The video itself streams directly
      // from yt-dlp to the browser and is never saved on this server.
      const titleFile = path.join(os.tmpdir(), `reelgrab-${crypto.randomUUID()}.txt`);
      let sessionCookieFile = null;
      let removeSessionCookieFile = false;
      let started = false;
      let errorText = '';
      let progressBuffer = '';
      const cleanupFiles = () => {
        fs.rm(titleFile, { force: true }, () => {});
        if (removeSessionCookieFile && sessionCookieFile) fs.rm(sessionCookieFile, { force: true }, () => {});
      };
      const failBeforeStream = (message) => {
        if (started || res.headersSent) return;
        reportProgress(jobId, { state: 'error', message });
        respondError(req, res, 422, message, jobId);
      };
      const downloaderArgs = [
        '--no-playlist', '--no-warnings', '--newline', '--no-colors', '--js-runtimes', 'node', '--concurrent-fragments', '16', '--buffer-size', '1M',
        '--progress-template', 'download:REELGRAB_PROGRESS:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
        '--progress-delta', '0.5',
        '--print-to-file', 'before_dl:%(title)s.%(ext)s', titleFile,
        '--format', 'best[ext=mp4]/best',
        '--output', '-', '--', videoUrl
      ];
      const instagramUrl = isInstagramUrl(videoUrl);
      const youtubeUrl = isYouTubeUrl(videoUrl);
      reportProgress(jobId, { state: 'preparing', message: 'Getting the video ready…' });
      if (instagramUrl) {
        try {
          if (INSTAGRAM_COOKIES_FILE) {
            sessionCookieFile = path.resolve(INSTAGRAM_COOKIES_FILE);
            if (!hasInstagramSessionCookie(fs.readFileSync(sessionCookieFile, 'utf8'))) {
              throw new Error('Configured Instagram cookie file has no Instagram session cookie.');
            }
          } else {
            const cookies = await downloadViaInstagramBrowser();
            if (!cookies.some((cookie) => cookie.name === 'sessionid')) {
              cleanupFiles();
              return failBeforeStream('GetReel’s Instagram browser is not signed in. Sign in there, confirm your account can view this Reel, then retry.');
            }
            sessionCookieFile = writeInstagramCookieFile(cookies);
            removeSessionCookieFile = true;
          }
          downloaderArgs.splice(0, 0, '--cookies', sessionCookieFile);
        } catch (error) {
          console.error('Could not load the Instagram session:', error.message);
          cleanupFiles();
          return failBeforeStream(INSTAGRAM_COOKIES_FILE
            ? 'The configured Instagram session file is missing or invalid. Check the Render Secret File and redeploy.'
            : 'Could not read GetReel’s local Instagram session. Open the GetReel sign-in window and try again.');
        }
      } else if (youtubeUrl && YOUTUBE_COOKIES_FILE) {
        try {
          sessionCookieFile = path.resolve(YOUTUBE_COOKIES_FILE);
          if (!hasYouTubeCookieEntries(fs.readFileSync(sessionCookieFile, 'utf8'))) {
            throw new Error('Configured YouTube cookie file has no YouTube cookie entries.');
          }
          downloaderArgs.splice(0, 0, '--cookies', sessionCookieFile);
        } catch (error) {
          console.error('Could not load the YouTube session:', error.message);
          cleanupFiles();
          return failBeforeStream('The configured YouTube session file is missing or invalid. Check the Render Secret File and redeploy.');
        }
      }
      if (res.destroyed) return cleanupFiles();
      // When the operator supplies a CA bundle, prefer the OS/Python trust path over
      // yt-dlp's bundled certifi roots. This is useful on Windows networks with managed CAs.
      if (process.env.SSL_CERT_FILE || process.env.CURL_CA_BUNDLE) {
        downloaderArgs.splice(3, 0, '--compat-options', 'no-certifi');
      }
      const bundledYtdlp = path.join(__dirname, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
      const downloaderPath = process.env.YTDLP_PATH || (fs.existsSync(bundledYtdlp) ? bundledYtdlp : 'yt-dlp');
      const downloader = spawn(downloaderPath, downloaderArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: process.env
      });
      downloader.stderr.on('data', (chunk) => {
        const text = chunk.toString();
        errorText += text;
        progressBuffer += text;
        const lines = progressBuffer.split(/\r?\n/);
        progressBuffer = lines.pop() || '';
        for (const line of lines) {
          const progress = line.match(/REELGRAB_PROGRESS:\s*([\d.]+)%\|([^|]*)\|([^|]*)/);
          if (progress) {
            reportProgress(jobId, {
              state: 'downloading',
              percent: Math.max(0, Math.min(100, Number(progress[1]))),
              speed: progress[2].trim(),
              eta: progress[3].trim()
            });
          }
        }
      });
      downloader.stdout.once('data', (chunk) => {
        started = true;
        const download = getDownloadName(titleFile);
        res.writeHead(200, downloadHeaders(download));
        res.write(chunk);
        downloader.stdout.pipe(res);
      });
      downloader.on('error', (err) => {
        cleanupFiles();
        if (err.code === 'ENOENT') return failBeforeStream('The downloader isn’t installed yet. Install yt-dlp, then restart the server.');
        failBeforeStream('We couldn’t start the download. Please try again.');
      });
      downloader.on('close', (code) => {
        if (!started) {
          logDownloaderFailure(videoUrl, code, errorText);
          failBeforeStream(code === 0 ? 'The platform did not return a video for that link.' : describeDownloadError(errorText));
        } else if (started && code !== 0) {
          let terminalReported = false;
          const reportTerminal = (state, message) => {
            if (terminalReported) return;
            terminalReported = true;
            reportProgress(jobId, { state, percent: state === 'complete' ? 100 : undefined, message });
          };
          if (res.writableFinished) {
            reportTerminal('complete', 'Download sent to your browser.');
          } else if (res.writableEnded && !res.destroyed) {
            res.once('finish', () => reportTerminal('complete', 'Download sent to your browser.'));
            res.once('close', () => {
              if (!res.writableFinished) reportTerminal('error', 'The download stopped before it finished.');
            });
          } else {
            reportTerminal('error', 'The download stopped before it finished.');
            if (!res.writableEnded) res.destroy();
          }
        } else if (code === 0) {
          reportProgress(jobId, { state: 'complete', percent: 100, message: 'Download sent to your browser.' });
        }
        cleanupFiles();
      });
      req.on('aborted', () => downloader.kill());
      res.on('close', () => { if (!res.writableEnded) downloader.kill(); });
    });
    return;
  }

  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
  const file = pathname === '/' ? 'index.html' : pathname === '/advertise' ? 'advertise.html' : pathname.slice(1);
  if (!['index.html', 'styles.css', 'interaction.css', 'app.js', 'ads.js', 'favicon.svg', 'favicon-ad.svg', 'favicon-test.svg', 'advertise.html', 'advertise.css', 'booking.css', 'advertise.js', 'advertise-status.js', 'advertise-success.html', 'advertise-status.html', 'admin-ads.html', 'admin-ads.js', 'video-tests.js', 'video-tests.css', 'page-preview.css', 'googlec67443821257d159.html'].includes(file)) return json(res, 404, { error: 'Not found.' });
  fs.readFile(path.join(__dirname, 'public', file), (err, data) => {
    if (err) return json(res, 404, { error: 'Not found.' });
    const type = file === 'googlec67443821257d159.html' ? 'text/plain; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/html; charset=utf-8';
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    res.end(data);
  });
  })().catch((error) => {
    console.error('Request failed:', error);
    if (!res.headersSent) json(res, 500, { error: 'The request could not be completed.' });
    else if (!res.destroyed) res.destroy();
  });
});

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function handleVisitorCount(res) {
  try {
    if (!ga4VisitorsRequest && (!ga4VisitorsCache || Date.now() >= ga4VisitorsCacheExpiresAt)) {
      ga4VisitorsRequest = fetchGA4TotalUsers();
    }
    if (ga4VisitorsRequest) {
      try {
        ga4VisitorsCache = await ga4VisitorsRequest;
        ga4VisitorsCacheExpiresAt = Date.now() + GA4_VISITORS_CACHE_MS;
      } finally {
        ga4VisitorsRequest = null;
      }
    }
    return json(res, 200, { visitors: ga4VisitorsCache });
  } catch (error) {
    console.error('Could not fetch the GA4 visitor count:', error);
    return json(res, 502, { error: 'Visitor count is temporarily unavailable.' });
  }
}

async function fetchGA4TotalUsers() {
  const accessToken = await getGA4AccessToken();
  let response;
  try {
    response = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${ga4PropertyId}:runReport`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: '2020-01-01', endDate: 'today' }],
        metrics: [{ name: 'totalUsers' }]
      }),
      signal: AbortSignal.timeout(8000)
    });
  } catch (error) {
    throw new Error(`GA4 Data API request failed: ${error.message}`);
  }

  let result;
  try { result = await response.json(); }
  catch (error) { throw new Error(`GA4 Data API returned invalid JSON: ${error.message}`); }
  if (!response.ok) {
    const detail = result?.error?.message ? `: ${result.error.message}` : '';
    throw new Error(`GA4 Data API returned HTTP ${response.status}${detail}.`);
  }
  const rawCount = result?.rows?.[0]?.metricValues?.[0]?.value || '0';
  const visitors = Number(rawCount);
  if (!Number.isSafeInteger(visitors) || visitors < 0) {
    throw new Error('GA4 Data API returned an invalid totalUsers count.');
  }
  return visitors;
}

async function getGA4AccessToken() {
  if (ga4AccessToken && Date.now() < ga4AccessTokenExpiresAt - 60_000) return ga4AccessToken;
  if (ga4AccessTokenRequest) return ga4AccessTokenRequest;

  ga4AccessTokenRequest = requestGA4AccessToken();
  try {
    return await ga4AccessTokenRequest;
  } finally {
    ga4AccessTokenRequest = null;
  }
}

async function requestGA4AccessToken() {
  const issuedAt = Math.floor(Date.now() / 1000);
  const encodedHeader = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const encodedClaims = Buffer.from(JSON.stringify({
    iss: ga4ServiceAccountEmail,
    scope: GA4_DATA_API_SCOPE,
    aud: GOOGLE_OAUTH_TOKEN_URL,
    iat: issuedAt,
    exp: issuedAt + 3600
  })).toString('base64url');
  const unsignedAssertion = `${encodedHeader}.${encodedClaims}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsignedAssertion), ga4ServiceAccountPrivateKey).toString('base64url');
  const assertion = `${unsignedAssertion}.${signature}`;

  let response;
  try {
    response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion
      }),
      signal: AbortSignal.timeout(8000)
    });
  } catch (error) {
    throw new Error(`Google OAuth token request failed: ${error.message}`);
  }

  let result;
  try { result = await response.json(); }
  catch (error) { throw new Error(`Google OAuth returned invalid JSON: ${error.message}`); }
  if (!response.ok || typeof result?.access_token !== 'string') {
    const detail = result?.error_description || result?.error || '';
    throw new Error(`Google OAuth token request returned HTTP ${response.status}${detail ? `: ${detail}` : ''}.`);
  }
  ga4AccessToken = result.access_token;
  ga4AccessTokenExpiresAt = Date.now() + Math.max(0, Number(result.expires_in) || 3600) * 1000;
  return ga4AccessToken;
}

function loadLocalEnv() {
  try {
    const contents = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z\d_]*)\s*=\s*(.*?)\s*$/);
      if (!match || match[1] in process.env) continue;
      let value = match[2];
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      process.env[match[1]] = value;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function handleCreateAdOrder(req, res) {
  const contentType = req.headers['content-type'] || '';
  const boundary = contentType.match(/multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundary) return json(res, 400, { error: 'Please submit the booking form with an ad image.' });
  let raw;
  try { raw = await readRequest(req, AD_UPLOAD_LIMIT + 64 * 1024); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }

  const parts = parseMultipart(raw, boundary[1] || boundary[2]);
  const fields = Object.fromEntries(parts.filter((part) => !part.filename).map((part) => [part.name, part.data.toString('utf8').trim()]));
  const creative = parts.find((part) => part.name === 'creative' && part.filename);
  const email = fields.email || '';
  if (!fields.company || fields.company.length > 120 || !fields.name || fields.name.length > 100
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 180
      || !['7day', '30day'].includes(fields.package) || fields.rights !== 'on') {
    return json(res, 400, { error: 'Check the required fields, campaign length, and ad rights confirmation.' });
  }
  if (fields.website) {
    try { if (new URL(fields.website).protocol !== 'https:') throw new Error(); }
    catch { return json(res, 400, { error: 'The advertiser website must be a valid HTTPS link.' }); }
  }
  const creativeType = creative && detectImageType(creative.data);
  if (!creative || creative.data.length > AD_UPLOAD_LIMIT || !creativeType) {
    return json(res, 400, { error: 'Upload a JPG, PNG, or WebP ad image under 8 MB.' });
  }
  const paymentConfig = getPaymentConfig(fields.package);
  const testOnly = isTestBookingModeAvailable();
  if (!paymentConfig.ready && !testOnly) {
    return json(res, 503, { error: 'Online booking is not open yet. Please contact us for current availability and pricing.' });
  }
  if (testOnly && !isAdminAuthorized(req)) return json(res, 401, { error: 'The admin password was not accepted.' });

  const id = crypto.randomUUID();
  const advertiserToken = crypto.randomBytes(32).toString('base64url');
  const creativeName = `creative.${creativeType.extension}`;
  const order = {
    id,
    advertiserToken,
    company: fields.company,
    name: fields.name,
    email,
    website: fields.website || '',
    package: fields.package,
    amountCents: testOnly ? 0 : paymentConfig.amountCents,
    currency: paymentConfig.currency,
    creativeName,
    creativeMimeType: creativeType.mimeType,
    creativeBytes: creative.data.length,
    status: testOnly ? 'upload_test' : 'checkout_pending',
    paymentStatus: testOnly ? 'not_applicable' : 'unpaid',
    testUpload: testOnly,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  try {
    await adStorage.saveCreative(id, creativeName, creative.data, creativeType.mimeType);
    await saveAdOrder(order);
  } catch (error) {
    console.error('Could not persist the ad booking:', error);
    return json(res, 503, { error: 'We could not securely save your booking. Please try again later.' });
  }

  if (testOnly) {
    return json(res, 201, {
      testMode: true,
      statusUrl: `/advertise/status?token=${encodeURIComponent(advertiserToken)}`,
      previewUrl: `/?ad-preview-id=${id}&ad-preview-token=${encodeURIComponent(advertiserToken)}`
    });
  }

  try {
    const session = await createStripeCheckout(order);
    order.stripeSessionId = session.id;
    order.status = 'awaiting_payment';
    order.updatedAt = new Date().toISOString();
    await saveAdOrder(order);
    return json(res, 201, { checkoutUrl: session.url, statusUrl: `/advertise/status?token=${encodeURIComponent(advertiserToken)}` });
  } catch (error) {
    order.status = 'checkout_error';
    order.error = String(error.message || 'Checkout setup failed').slice(0, 300);
    order.updatedAt = new Date().toISOString();
    await saveAdOrder(order);
    return json(res, 502, { error: error.publicMessage || 'We couldn’t start secure checkout. Your uploaded creative was saved with this booking request; please contact us for help.' });
  }
}

async function handleStripeWebhook(req, res) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET || '';
  if (!secret) return json(res, 503, { error: 'Stripe webhook is not configured.' });
  let body;
  try { body = await readRequest(req, 1024 * 1024); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }
  if (!verifyStripeSignature(body, req.headers['stripe-signature'], secret)) return json(res, 400, { error: 'Invalid webhook signature.' });
  let event;
  try { event = JSON.parse(body.toString('utf8')); }
  catch { return json(res, 400, { error: 'Invalid event body.' }); }
  if (event.type === 'refund.updated') {
    const refund = event.data?.object;
    const refundOrder = refund?.metadata?.ad_order_id ? await readAdOrder(refund.metadata.ad_order_id) : null;
    if (refundOrder && refundOrder.stripeRefundId === refund.id) {
      refundOrder.paymentStatus = refund.status || refundOrder.paymentStatus;
      if (refund.status === 'succeeded') refundOrder.status = 'rejected_refunded';
      if (refund.status === 'failed' || refund.status === 'canceled') refundOrder.status = 'rejected_refund_failed';
      refundOrder.updatedAt = new Date().toISOString();
      await saveAdOrder(refundOrder);
    }
    return json(res, 200, { received: true });
  }
  const session = event.data?.object;
  const order = session?.metadata?.ad_order_id ? await readAdOrder(session.metadata.ad_order_id) : null;
  if (order && (!order.stripeSessionId || order.stripeSessionId === session.id)) {
    if (event.type === 'checkout.session.completed' && session.payment_status === 'paid') {
      order.status = 'paid_pending_review';
      order.paymentStatus = 'paid';
      order.paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || '';
    } else if (event.type === 'checkout.session.async_payment_succeeded') {
      order.status = 'paid_pending_review';
      order.paymentStatus = 'paid';
      order.paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || '';
    } else if (event.type === 'checkout.session.async_payment_failed') {
      order.status = 'payment_failed';
      order.paymentStatus = 'failed';
    } else if (event.type === 'checkout.session.expired' && order.paymentStatus !== 'paid') {
      order.status = 'checkout_expired';
      order.paymentStatus = 'unpaid';
    }
    order.updatedAt = new Date().toISOString();
    await saveAdOrder(order);
  }
  return json(res, 200, { received: true });
}

async function handleAdminDecision(req, res, id, decision) {
  let raw;
  try { raw = await readRequest(req, 4096); }
  catch (error) { return json(res, error.status || 400, { error: error.message }); }
  const order = await readAdOrder(id);
  if (!order) return json(res, 404, { error: 'Booking not found.' });
  if (decision === 'approve') {
    if (order.status !== 'paid_pending_review') return json(res, 409, { error: 'Only paid bookings awaiting review can be approved.' });
    order.status = 'running';
    order.reviewedAt = new Date().toISOString();
    order.campaignStartsAt = order.reviewedAt;
    const durationDays = order.package === '7day' ? 7 : 30;
    order.campaignEndsAt = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();
    order.impressions = 0;
    order.clicks = 0;
  } else {
    if (order.status !== 'paid_pending_review' || !order.paymentIntentId) return json(res, 409, { error: 'Only paid bookings with a confirmed payment can be rejected and refunded.' });
    try {
      const refund = await stripeRequest('/v1/refunds', { payment_intent: order.paymentIntentId, reason: 'requested_by_customer', 'metadata[ad_order_id]': order.id });
      order.stripeRefundId = refund.id;
      order.status = 'rejected_refund_requested';
      order.paymentStatus = refund.status || 'pending';
      order.reviewedAt = new Date().toISOString();
    } catch (error) {
      return json(res, 502, { error: error.publicMessage || 'Stripe could not create the refund. No order status was changed.' });
    }
  }
  order.updatedAt = new Date().toISOString();
  await saveAdOrder(order);
  return json(res, 200, { status: order.status });
}

function getPaymentConfig(packageName) {
  const amountCents = Number(packageName === '7day' ? process.env.ADS_PRICE_7DAY_CENTS : process.env.ADS_PRICE_30DAY_CENTS);
  const currency = (process.env.ADS_CURRENCY || 'usd').toLowerCase();
  const ready = Boolean(/^sk_(?:test|live)_[A-Za-z\d]+$/.test(process.env.STRIPE_SECRET_KEY || '')
    && /^whsec_[A-Za-z\d]+$/.test(process.env.STRIPE_WEBHOOK_SECRET || '')
    && process.env.PUBLIC_BASE_URL && /^https:\/\//i.test(process.env.PUBLIC_BASE_URL)
    && !/\.example(?:\/|$)/i.test(process.env.PUBLIC_BASE_URL)
    && (process.env.ADS_ADMIN_PASSWORD || '').length >= 16
    && Number.isInteger(amountCents) && amountCents > 0
    && /^[a-z]{3}$/.test(currency)
    && (process.env.RENDER !== 'true' || adStorage.isRemote));
  return { ready, amountCents, currency };
}

function isTestBookingModeAvailable() {
  return process.env.ADS_ENABLE_TEST_BOOKINGS === 'true'
    && adStorage.isRemote;
}

async function createStripeCheckout(order) {
  const base = process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  return stripeRequest('/v1/checkout/sessions', {
    mode: 'payment',
    'payment_method_types[0]': 'card',
    'line_items[0][price_data][currency]': order.currency,
    'line_items[0][price_data][unit_amount]': String(order.amountCents),
    'line_items[0][price_data][product_data][name]': `Reelgrab top ad placement — ${order.package === '7day' ? '7 days' : '30 days'}`,
    'line_items[0][quantity]': '1',
    customer_email: order.email,
    client_reference_id: order.id,
    'metadata[ad_order_id]': order.id,
    success_url: `${base}/advertise/success?token=${encodeURIComponent(order.advertiserToken)}`,
    cancel_url: `${base}/advertise/status?token=${encodeURIComponent(order.advertiserToken)}&checkout=cancelled`
  });
}

async function stripeRequest(endpoint, fields) {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) throw Object.assign(new Error('Stripe is not configured.'), { publicMessage: 'Online checkout is not configured.' });
  const response = await fetch(`https://api.stripe.com${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${secret}:`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams(fields)
  });
  const data = await response.json();
  if (!response.ok) {
    const message = data.error?.message || 'Stripe request failed.';
    throw Object.assign(new Error(message), { publicMessage: `Secure checkout could not be created: ${message}` });
  }
  return data;
}

function verifyStripeSignature(body, header, secret) {
  if (typeof header !== 'string') return false;
  const pieces = header.split(',').map((part) => part.split('='));
  const timestamp = pieces.find(([key]) => key === 't')?.[1];
  const signatures = pieces.filter(([key]) => key === 'v1').map(([, value]) => value);
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest();
  return signatures.some((signature) => {
    if (!/^[a-f\d]{64}$/i.test(signature)) return false;
    return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
  });
}

function readRequest(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        reject(Object.assign(new Error('Upload is too large.'), { status: 413 }));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buffer, boundaryText) {
  const boundary = Buffer.from(`--${boundaryText}`);
  const result = [];
  let cursor = buffer.indexOf(boundary);
  while (cursor >= 0) {
    cursor += boundary.length;
    if (buffer.subarray(cursor, cursor + 2).toString() === '--') break;
    if (buffer.subarray(cursor, cursor + 2).toString() === '\r\n') cursor += 2;
    const headerEnd = buffer.indexOf(Buffer.from('\r\n\r\n'), cursor);
    if (headerEnd < 0) break;
    const headers = buffer.subarray(cursor, headerEnd).toString('latin1');
    const disposition = headers.match(/content-disposition:\s*form-data;([^\r\n]+)/i)?.[1] || '';
    const name = disposition.match(/(?:^|;)\s*name="([^"]+)"/i)?.[1];
    const filename = disposition.match(/(?:^|;)\s*filename="([^"]*)"/i)?.[1];
    const dataStart = headerEnd + 4;
    const nextBoundary = buffer.indexOf(boundary, dataStart);
    if (nextBoundary < 0) break;
    let dataEnd = nextBoundary;
    if (buffer.subarray(dataEnd - 2, dataEnd).toString() === '\r\n') dataEnd -= 2;
    if (name) result.push({ name, filename, data: buffer.subarray(dataStart, dataEnd) });
    cursor = nextBoundary;
  }
  return result;
}

function detectImageType(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { extension: 'jpg', mimeType: 'image/jpeg' };
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { extension: 'png', mimeType: 'image/png' };
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return { extension: 'webp', mimeType: 'image/webp' };
  return null;
}

function saveAdOrder(order) {
  return adStorage.saveAdOrder(order);
}

function readAdOrder(id) {
  return adStorage.readAdOrder(id);
}

async function readAdOrderByToken(token) {
  if (!/^[A-Za-z\d_-]{43}$/.test(token)) return null;
  for (const order of await listAdOrders()) {
    if (matchesAdvertiserToken(order, token)) return order;
  }
  return null;
}

function matchesAdvertiserToken(order, token) {
  if (typeof token !== 'string' || !/^[A-Za-z\d_-]{43}$/.test(token)) return false;
  const supplied = Buffer.from(token);
  const expected = Buffer.from(order.advertiserToken || '');
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

async function listAdOrders() {
  const orders = await adStorage.listAdOrders();
  for (const order of orders) {
    if (order.status === 'running' && order.campaignEndsAt && new Date(order.campaignEndsAt) <= new Date()) {
      order.status = 'ended';
      order.updatedAt = new Date().toISOString();
      await saveAdOrder(order);
    }
  }
  return orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function publicOrderStatus(order) {
  const impressions = order.impressions || 0;
  const clicks = order.clicks || 0;
  return {
    id: order.id,
    package: order.package,
    amountCents: order.amountCents,
    currency: order.currency,
    status: order.status,
    paymentStatus: order.paymentStatus,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    campaignStartsAt: order.campaignStartsAt || null,
    campaignEndsAt: order.campaignEndsAt || null,
    impressions,
    clicks,
    ctrPercent: impressions ? Number(((clicks / impressions) * 100).toFixed(2)) : 0
  };
}

async function serveApprovedCreative(res, id) {
  const order = await readAdOrder(id);
  if (!order || order.status !== 'running' || new Date(order.campaignEndsAt) <= new Date()) return json(res, 404, { error: 'Ad is not active.' });
  const data = await adStorage.readCreative(id, order.creativeName);
  if (!data) return json(res, 404, { error: 'Ad creative not found.' });
  res.writeHead(200, {
    'Content-Type': order.creativeMimeType,
    'Content-Length': data.length,
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(data);
}

async function serveTestCreativePreview(res, id, token) {
  const order = await readAdOrder(id);
  if (!order?.testUpload || !matchesAdvertiserToken(order, token)) return json(res, 404, { error: 'Ad preview not found.' });
  const data = await adStorage.readCreative(id, order.creativeName);
  if (!data) return json(res, 404, { error: 'Ad preview not found.' });
  res.writeHead(200, {
    'Content-Type': order.creativeMimeType,
    'Content-Length': data.length,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(data);
}

async function handleAdMetric(res, id, kind) {
  const order = await readAdOrder(id);
  if (!order || order.status !== 'running' || new Date(order.campaignEndsAt) <= new Date()) return json(res, 404, { error: 'Ad is not active.' });
  if (kind === 'click') {
    order.clicks = (order.clicks || 0) + 1;
    order.updatedAt = new Date().toISOString();
    await saveAdOrder(order);
    if (!order.website) return json(res, 404, { error: 'Ad destination is not set.' });
    res.writeHead(302, { Location: order.website, 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  order.impressions = (order.impressions || 0) + 1;
  order.updatedAt = new Date().toISOString();
  await saveAdOrder(order);
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

function isAdminAuthorized(req) {
  const password = process.env.ADS_ADMIN_PASSWORD || '';
  const header = req.headers.authorization || '';
  if (!password || !header.startsWith('Basic ')) return false;
  let decoded;
  try { decoded = Buffer.from(header.slice(6), 'base64').toString('utf8'); } catch { return false; }
  const supplied = Buffer.from(decoded.slice(decoded.indexOf(':') + 1));
  const expected = Buffer.from(password);
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

function requireAdmin(res) {
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Reelgrab ad review"', 'Cache-Control': 'no-store' });
  res.end('Admin access required.');
}

async function sendAdCreative(res, id) {
  const order = await readAdOrder(id);
  if (!order) return json(res, 404, { error: 'Creative not found.' });
  const data = await adStorage.readCreative(id, order.creativeName);
  if (!data) return json(res, 404, { error: 'Creative not found.' });
  res.writeHead(200, { 'Content-Type': order.creativeMimeType, 'Content-Length': data.length, 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
  res.end(data);
}

function sendFile(res, filename, type) {
  fs.readFile(filename, (error, data) => {
    if (error) return json(res, 404, { error: 'Not found.' });
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

function reportProgress(jobId, payload) {
  if (!jobId) return;
  if (payload.state === 'complete' || payload.state === 'error') {
    const result = { payload, expiresAt: Date.now() + PROGRESS_RESULT_TTL_MS };
    progressResults.set(jobId, result);
    const cleanup = setTimeout(() => {
      if (progressResults.get(jobId) === result) progressResults.delete(jobId);
    }, PROGRESS_RESULT_TTL_MS);
    cleanup.unref();
  }
  const message = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of progressStreams.get(jobId) || []) client.write(message);
}

function respondError(req, res, status, message, jobId = null) {
  if ((req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')) {
    const safeMessage = JSON.stringify(message).replace(/</g, '\\u003c');
    const safeJobId = JSON.stringify(jobId);
    const html = `<!doctype html><meta charset="utf-8"><script>parent.postMessage({type:"reelgrab-download-error",message:${safeMessage},jobId:${safeJobId}},location.origin)</script>`;
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(html);
    return;
  }
  json(res, status, { error: message });
}

function getDownloadName(titleFile) {
  let printedName = '';
  try { printedName = fs.readFileSync(titleFile, 'utf8').split(/\r?\n/, 1)[0].trim(); } catch {}
  const match = printedName.match(/\.([a-z\d]{1,8})$/i);
  const extension = (match ? match[1] : 'mp4').toLowerCase();
  let title = (match ? printedName.slice(0, -(match[1].length + 1)) : printedName)
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  title = Array.from(title || 'video').slice(0, 150).join('');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title)) title = `_${title}`;
  const filename = `${title}.${extension}`;
  const asciiName = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const mimeTypes = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska' };
  return { filename, asciiName, mimeType: mimeTypes[extension] || 'application/octet-stream' };
}

function downloadHeaders({ filename, asciiName, mimeType }) {
  return {
    'Content-Type': mimeType,
    'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
}

function describeDownloadError(stderr) {
  if (/sign in to confirm .*not a bot|confirm you(?:'|’)re not a bot/i.test(stderr)) {
    return YOUTUBE_COOKIES_FILE
      ? 'YouTube rejected the configured session. Export fresh cookies from a signed-in YouTube account and replace the Render Secret File.'
      : 'YouTube is asking this server to verify it is not automated. The site owner must configure signed-in YouTube cookies for Render.';
  }
  if (/this content isn't available to everyone|can't be seen by certain audiences/i.test(stderr)) {
    return 'Instagram still reports an audience restriction. Check that the account signed in through GetReel can view this Reel, then retry.';
  }
  if (/certificate verify failed|unable to get local issuer certificate|CERTIFICATE_VERIFY_FAILED/i.test(stderr)) {
    return 'The secure connection to the video platform could not be verified. The site owner needs to configure a trusted certificate bundle.';
  }
  if (/private account|private post|not authorized to access|login required|sign in to access|authentication required/i.test(stderr)) {
    return 'This post requires a signed-in account that can view it. For Instagram, sign in through GetReel and retry.';
  }
  if (/rate.?limit|too many requests|HTTP Error 429/i.test(stderr)) {
    return 'The platform is temporarily limiting requests. Please wait a little and try again.';
  }
  if (/empty media response|requested content is not available/i.test(stderr)) {
    return 'The platform did not provide the video to the downloader. The post may require a login, or downloads may be temporarily blocked.';
  }
  if (/HTTP Error 403|Forbidden/i.test(stderr)) {
    return 'The platform blocked this download request. Please try again later, or check that the post is publicly available.';
  }
  if (/Unsupported URL/i.test(stderr)) {
    return 'That link format is not supported. Try copying the link directly from the post or reel.';
  }
  if (/yt-dlp.*out of date|update yt-dlp/i.test(stderr)) {
    return 'The downloader needs an update. Please contact the site owner.';
  }
  const errorLine = stderr.split(/\r?\n/).filter((line) => /\bERROR:/i.test(line)).pop();
  if (errorLine) {
    const detail = errorLine.replace(/^.*?\bERROR:\s*/i, '')
      .replace(/https?:\/\/\S+/gi, '[link]')
      .replace(/\b(?:[A-Za-z]:\\|\/(?:etc|tmp|home)\/)[^\s]+/g, '[path]')
      .replace(/\s+/g, ' ')
      .slice(0, 240);
    if (detail) return `The downloader reported: ${detail}`;
  }
  return 'We couldn’t get a video from that link. Check that the post is public, then try again.';
}

async function openInstagramLoginBrowser() {
  fs.mkdirSync(INSTAGRAM_BROWSER_PROFILE, { recursive: true });
  let context = instagramLoginContext;
  if (!context) {
    context = await chromium.launchPersistentContext(INSTAGRAM_BROWSER_PROFILE, {
      headless: false,
      viewport: { width: 1280, height: 820 }
    });
    instagramLoginContext = context;
    context.on('close', () => {
      if (instagramLoginContext === context) instagramLoginContext = null;
    });
  }
  const page = context.pages()[0] || await context.newPage();
  await page.goto('https://www.instagram.com/accounts/login/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.bringToFront();
}

async function downloadViaInstagramBrowser() {
  fs.mkdirSync(INSTAGRAM_BROWSER_PROFILE, { recursive: true });
  if (instagramLoginContext) return instagramLoginContext.cookies('https://www.instagram.com');
  const pendingCookies = instagramCookieQueue.then(async () => {
    if (instagramLoginContext) return instagramLoginContext.cookies('https://www.instagram.com');
    const context = await chromium.launchPersistentContext(INSTAGRAM_BROWSER_PROFILE, {
      headless: true,
      viewport: { width: 1280, height: 820 }
    });
    try { return await context.cookies('https://www.instagram.com'); }
    finally { await context.close(); }
  });
  instagramCookieQueue = pendingCookies.then(() => undefined, () => undefined);
  return pendingCookies;
}

function writeInstagramCookieFile(cookies) {
  const cookieFile = path.join(os.tmpdir(), `reelgrab-instagram-${crypto.randomUUID()}.cookies`);
  try { fs.writeFileSync(cookieFile, formatNetscapeCookies(cookies), { mode: 0o600 }); }
  catch (error) {
    fs.rmSync(cookieFile, { force: true });
    throw error;
  }
  return cookieFile;
}

function logDownloaderFailure(videoUrl, exitCode, stderr) {
  let host = 'unknown platform';
  try { host = new URL(videoUrl).hostname; } catch { /* URL validation already handles this. */ }
  const summary = stderr.split(/\r?\n/)
    .filter((line) => /\b(?:ERROR|WARNING):/i.test(line))
    .join(' ')
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .slice(-1000);
  console.warn(`[yt-dlp] ${host} exited with code ${exitCode}${summary ? `: ${summary}` : ''}`);
}

server.listen(PORT, HOST, () => console.log(`Reelgrab is running at http://${HOST}:${PORT}`));

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '..');
const ADMIN_PASSWORD = 'temporary-test-admin-password';

test('no-payment test bookings require admin auth and stay unpublished', async (t) => {
  const objects = new Map();
  let failListings = false;
  const storageServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.headers.apikey !== 'test-storage-key') {
      res.writeHead(401).end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/storage/v1/object/list/ad-creatives') {
      if (failListings) {
        res.writeHead(403).end();
        return;
      }
      const body = await readBody(req);
      const { prefix } = JSON.parse(body.toString('utf8'));
      const names = [...objects.keys()]
        .filter((name) => name.startsWith(`${prefix}/`))
        .map((name) => name.slice(prefix.length + 1).split('/')[0]);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([...new Set(names)].map((name) => ({ name }))));
      return;
    }
    const objectPath = decodeURIComponent(url.pathname.split('/storage/v1/object/ad-creatives/')[1] || '');
    if (!objectPath) {
      res.writeHead(404).end();
      return;
    }
    if (req.method === 'POST') {
      objects.set(objectPath, await readBody(req));
      res.writeHead(200).end();
      return;
    }
    const object = objects.get(objectPath);
    if (!object) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200).end(object);
  });

  await listen(storageServer);
  const storagePort = storageServer.address().port;
  const appPort = await findAvailablePort();
  const app = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(appPort),
      RENDER: 'true',
      ADS_ADMIN_PASSWORD: ADMIN_PASSWORD,
      ADS_ENABLE_TEST_BOOKINGS: 'true',
      ADS_MAINPAGE_ENABLED: 'false',
      GA_MEASUREMENT_ID: 'G-TEST123ABC',
      GA4_PROPERTY_ID: '',
      GA4_SERVICE_ACCOUNT_EMAIL: '',
      GA4_SERVICE_ACCOUNT_PRIVATE_KEY: '',
      SUPABASE_URL: `http://127.0.0.1:${storagePort}`,
      SUPABASE_SERVICE_ROLE_KEY: 'test-storage-key',
      SUPABASE_STORAGE_BUCKET: 'ad-creatives',
      STRIPE_SECRET_KEY: 'sk_test_noCheckoutShouldHappen',
      STRIPE_WEBHOOK_SECRET: 'whsec_noCheckoutShouldHappen',
      PUBLIC_BASE_URL: 'https://getreel.onrender.com',
      ADS_PRICE_7DAY_CENTS: '19900',
      ADS_CURRENCY: 'USD'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let appOutput = '';
  app.stdout.on('data', (chunk) => { appOutput += chunk.toString(); });
  app.stderr.on('data', (chunk) => { appOutput += chunk.toString(); });
  t.after(async () => {
    app.kill();
    await closeServer(storageServer);
  });

  const baseUrl = `http://127.0.0.1:${appPort}`;
  let configResponse;
  const startupDeadline = Date.now() + 10000;
  while (Date.now() < startupDeadline) {
    if (app.exitCode !== null) throw new Error(`GetReel exited during startup: ${appOutput}`);
    try {
      configResponse = await fetch(`${baseUrl}/api/config`);
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  assert.ok(configResponse, `GetReel did not start in time: ${appOutput}`);
  const config = await configResponse.json();
  assert.equal(config.checkoutEnabled, true);
  assert.equal(config.testBookingsEnabled, true);
  assert.equal(config.mainPageAdsEnabled, false);
  assert.equal(config.analyticsMeasurementId, 'G-TEST123ABC');
  assert.equal(config.visitorCounterEnabled, false);

  const authorization = `Basic ${Buffer.from(`admin:${ADMIN_PASSWORD}`).toString('base64')}`;
  const advertisePage = await fetch(`${baseUrl}/advertise`);
  assert.match(await advertisePage.text(), /favicon-ad\.svg/);
  const homepage = await fetch(`${baseUrl}/`);
  const homepageHtml = await homepage.text();
  assert.match(homepageHtml, /id="site-banner"[^>]*hidden/);
  assert.match(homepageHtml, /id="advertise-link" href="\/advertise" hidden/);
  assert.match(homepageHtml, /id="visitor-counter" class="footer-visitor-counter" hidden/);
  assert.equal((await fetch(`${baseUrl}/api/visitor-count`)).status, 503);
  const verification = await fetch(`${baseUrl}/googlec67443821257d159.html`);
  assert.equal(verification.status, 200);
  assert.match(verification.headers.get('content-type'), /text\/plain/);
  assert.equal((await verification.text()).trim(), 'google-site-verification: googlec67443821257d159.html');
  const appScript = await fetch(`${baseUrl}/app.js`);
  const appScriptText = await appScript.text();
  assert.match(appScriptText, /download_click/);
  assert.match(appScriptText, /advertise_click/);
  assert.match(appScriptText, /page_location: `\$\{window\.location\.origin\}\$\{window\.location\.pathname\}`/);
  const adminScript = await fetch(`${baseUrl}/admin-ads.js`);
  assert.equal(adminScript.status, 200);
  assert.match(await adminScript.text(), /admin\/api\/orders/);
  const adminPage = await fetch(`${baseUrl}/admin/video-tests`, { headers: { Authorization: authorization } });
  assert.match(await adminPage.text(), /favicon-test\.svg/);
  assert.equal((await fetch(`${baseUrl}/admin/api/orders`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/admin/api/orders`, { headers: { Authorization: authorization } })).status, 200);
  for (const icon of ['favicon-ad.svg', 'favicon-test.svg']) {
    const iconResponse = await fetch(`${baseUrl}/${icon}`);
    assert.equal(iconResponse.status, 200);
    assert.match(iconResponse.headers.get('content-type'), /image\/svg\+xml/);
  }

  const form = new FormData();
  form.set('company', 'Upload test');
  form.set('name', 'Admin tester');
  form.set('email', 'admin@example.com');
  form.set('website', 'https://example.com');
  form.set('package', '7day');
  form.set('rights', 'on');
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  form.set('creative', new Blob([image], { type: 'image/png' }), 'test.png');

  const unauthorized = await fetch(`${baseUrl}/api/ad-orders`, { method: 'POST', body: form });
  assert.equal(unauthorized.status, 401);

  const uploaded = await fetch(`${baseUrl}/api/ad-orders`, {
    method: 'POST',
    headers: { Authorization: authorization },
    body: form
  });
  const uploadedBody = await uploaded.text();
  assert.equal(uploaded.status, 201, uploadedBody);
  const result = JSON.parse(uploadedBody);
  assert.equal(result.testMode, true);
  assert.equal(typeof result.checkoutUrl, 'undefined');
  const homepagePreview = new URL(result.previewUrl, baseUrl);
  assert.equal(homepagePreview.pathname, '/');
  const previewParams = new URLSearchParams(homepagePreview.search);
  const previewRequest = await fetch(`${baseUrl}/api/ads/preview?id=${encodeURIComponent(previewParams.get('ad-preview-id'))}&token=${encodeURIComponent(previewParams.get('ad-preview-token'))}`);
  const previewData = await previewRequest.json();
  assert.equal(previewRequest.status, 200);
  assert.equal(previewData.preview, true);
  const previewImage = await fetch(`${baseUrl}${previewData.ad.imageUrl}`);
  assert.equal(previewImage.status, 200);
  assert.equal(previewImage.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await previewImage.arrayBuffer()), image);
  const invalidPreview = await fetch(`${baseUrl}/api/ads/preview?id=${encodeURIComponent(previewParams.get('ad-preview-id'))}&token=${'a'.repeat(43)}`);
  assert.equal(invalidPreview.status, 404);
  const publicAd = await fetch(`${baseUrl}/api/ads/current`);
  assert.deepEqual((await publicAd.json()).ad, null);

  const token = new URL(result.statusUrl, baseUrl).searchParams.get('token');
  const statusResponse = await fetch(`${baseUrl}/api/ad-orders/${encodeURIComponent(token)}`);
  const status = await statusResponse.json();
  assert.equal(status.status, 'upload_test');
  assert.equal(status.paymentStatus, 'not_applicable');

  const adminOrders = await fetch(`${baseUrl}/admin/api/orders`, { headers: { Authorization: authorization } });
  const [order] = await adminOrders.json();
  assert.equal(order.testUpload, true);
  assert.equal(order.status, 'upload_test');
  assert.equal(order.amountCents, 0);

  const creativeResponse = await fetch(`${baseUrl}/admin/api/orders/${order.id}/creative`, { headers: { Authorization: authorization } });
  assert.equal(creativeResponse.status, 200);
  assert.deepEqual(Buffer.from(await creativeResponse.arrayBuffer()), image);

  const activeCreative = await fetch(`${baseUrl}/ads/${order.id}/creative`);
  assert.equal(activeCreative.status, 404);
  const approval = await fetch(`${baseUrl}/admin/api/orders/${order.id}/approve`, { method: 'POST', headers: { Authorization: authorization } });
  assert.equal(approval.status, 409);

  failListings = true;
  const storageFailure = await fetch(`${baseUrl}/admin/api/orders`, { headers: { Authorization: authorization } });
  assert.equal(storageFailure.status, 503);
  assert.match((await storageFailure.json()).error, /storage HTTP 403/);
  const disabledAds = await fetch(`${baseUrl}/api/ads/current`);
  assert.equal(disabledAds.status, 200);
  assert.deepEqual((await disabledAds.json()).ad, null);
});

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
}

async function findAvailablePort() {
  const server = http.createServer();
  await listen(server);
  const { port } = server.address();
  await closeServer(server);
  return port;
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    if (!server.listening) return resolve();
    server.close((error) => error ? reject(error) : resolve());
  });
}

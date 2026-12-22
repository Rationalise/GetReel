const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createAdStorage } = require('../lib/ad-storage');

const ORDER_ID = '123e4567-e89b-12d3-a456-426614174000';
const OTHER_ORDER_ID = '123e4567-e89b-12d3-a456-426614174001';

test('local ad storage persists and lists orders and creatives', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'getreel-ad-storage-'));
  try {
    const storage = createAdStorage({ directory });
    const order = { id: ORDER_ID, status: 'awaiting_payment' };
    const creative = Buffer.from('image bytes');

    await storage.saveAdOrder(order);
    await storage.saveCreative(ORDER_ID, 'creative.png', creative, 'image/png');

    assert.deepEqual(await storage.readAdOrder(ORDER_ID), order);
    assert.deepEqual(await storage.listAdOrders(), [order]);
    assert.deepEqual(await storage.readCreative(ORDER_ID, 'creative.png'), creative);
    assert.equal(await storage.readAdOrder('invalid'), null);
    assert.equal(await storage.readCreative(OTHER_ORDER_ID, 'creative.png'), null);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Supabase storage keeps order records and creatives in a private bucket', async () => {
  const objects = new Map();
  const requests = [];
  const storage = createAdStorage({
    directory: 'unused',
    supabaseUrl: 'https://project.supabase.co/',
    serviceRoleKey: 'server-only-key',
    bucket: 'ad-creatives',
    fetchImpl: async (url, options = {}) => {
      requests.push({ url: String(url), options });
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/object/list/ad-creatives')) {
        const { prefix } = JSON.parse(options.body);
        const names = [...objects.keys()]
          .filter((name) => name.startsWith(`${prefix}/`))
          .map((name) => name.slice(prefix.length + 1).split('/')[0]);
        return Response.json([...new Set(names)].map((name) => ({ name })));
      }

      const objectPath = decodeURIComponent(parsed.pathname.split('/object/ad-creatives/')[1] || '');
      if (options.method === 'POST') {
        objects.set(objectPath, Buffer.from(options.body));
        return new Response(null, { status: 200 });
      }
      const data = objects.get(objectPath);
      return data ? new Response(data) : new Response(null, { status: 404 });
    }
  });
  const order = { id: ORDER_ID, status: 'running' };
  const creative = Buffer.from('remote image');

  await storage.saveAdOrder(order);
  await storage.saveCreative(ORDER_ID, 'creative.webp', creative, 'image/webp');

  assert.equal(storage.isRemote, true);
  assert.deepEqual(await storage.readAdOrder(ORDER_ID), order);
  assert.deepEqual(await storage.listAdOrders(), [order]);
  assert.deepEqual(await storage.readCreative(ORDER_ID, 'creative.webp'), creative);
  assert.equal(requests.every(({ options }) => options.headers.apikey === 'server-only-key'), true);
  assert.equal(objects.has(`orders/${ORDER_ID}.json`), true);
  assert.equal(objects.has(`creatives/${ORDER_ID}/creative.webp`), true);
});

test('partial Supabase configuration is rejected instead of silently using local storage', () => {
  assert.throws(() => createAdStorage({
    directory: 'unused',
    supabaseUrl: 'https://project.supabase.co',
    bucket: 'ad-creatives'
  }), /SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET/);
});

test('Supabase listing failures retain the provider message for Render logs', async () => {
  const storage = createAdStorage({
    supabaseUrl: 'https://project.supabase.co',
    serviceRoleKey: 'server-only-key',
    bucket: 'ad-creatives',
    fetchImpl: async () => Response.json({ message: 'Bucket not found' }, { status: 404 })
  });
  await assert.rejects(storage.listAdOrders(), /HTTP 404\): Bucket not found/);
});

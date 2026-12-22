const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ORDER_ID_PATTERN = /^[a-f\d-]{36}$/i;
const CREATIVE_NAME_PATTERN = /^creative\.(?:jpg|png|webp)$/;
const OBJECTS_PER_PAGE = 1000;

function createAdStorage({ directory, supabaseUrl = '', serviceRoleKey = '', bucket = '', fetchImpl = globalThis.fetch }) {
  const credentials = [supabaseUrl, serviceRoleKey, bucket].map((value) => String(value || '').trim());
  const hasSupabaseSetting = credentials.some(Boolean);
  if (hasSupabaseSetting && credentials.some((value) => !value)) {
    throw new Error('Supabase storage requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET.');
  }

  const [configuredUrl, key, bucketName] = credentials;
  const baseUrl = configuredUrl.replace(/\/+$/, '');
  const remote = hasSupabaseSetting;
  if (remote) {
    const parsedUrl = new URL(configuredUrl);
    if (!['https:', 'http:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
      throw new Error('SUPABASE_URL must be an HTTP(S) project URL without embedded credentials.');
    }
    if (typeof fetchImpl !== 'function') throw new Error('A Fetch API implementation is required for Supabase storage.');
  } else if (!directory) {
    throw new Error('An ad-order directory is required when Supabase storage is not configured.');
  }

  async function saveAdOrder(order) {
    if (!order || !ORDER_ID_PATTERN.test(order.id || '')) throw new Error('Invalid ad order ID.');
    const objectPath = `orders/${order.id}.json`;
    const data = Buffer.from(JSON.stringify(order, null, 2));
    if (remote) return uploadObject(objectPath, data, 'application/json');
    await fs.mkdir(directory, { recursive: true });
    const filename = path.join(directory, `${order.id}.json`);
    const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporary, data, { flag: 'wx' });
    await fs.rename(temporary, filename);
  }

  async function readAdOrder(id) {
    if (!ORDER_ID_PATTERN.test(id)) return null;
    const data = remote
      ? await downloadObject(`orders/${id}.json`)
      : await readLocalFile(path.join(directory, `${id}.json`));
    return data ? JSON.parse(data.toString('utf8')) : null;
  }

  async function listAdOrders() {
    if (remote) {
      const objectNames = await listObjects('orders');
      const orders = [];
      for (const name of objectNames) {
        const orderId = path.posix.basename(name).match(/^([a-f\d-]{36})\.json$/i)?.[1];
        if (!orderId) continue;
        const order = await readAdOrder(orderId);
        if (order) orders.push(order);
      }
      return orders;
    }

    let names;
    try { names = await fs.readdir(directory); }
    catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const orders = [];
    for (const name of names) {
      const orderId = name.match(/^([a-f\d-]{36})\.json$/i)?.[1];
      if (!orderId) continue;
      const order = await readAdOrder(orderId);
      if (order) orders.push(order);
    }
    return orders;
  }

  async function saveCreative(id, name, data, mimeType) {
    validateCreativePath(id, name);
    const objectPath = `creatives/${id}/${name}`;
    if (remote) return uploadObject(objectPath, data, mimeType);
    const folder = path.join(directory, id);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, name), data, { flag: 'wx' });
  }

  async function readCreative(id, name) {
    validateCreativePath(id, name);
    const objectPath = `creatives/${id}/${name}`;
    return remote
      ? downloadObject(objectPath)
      : readLocalFile(path.join(directory, id, name));
  }

  async function uploadObject(objectPath, data, contentType) {
    const response = await fetchImpl(objectUrl(objectPath), {
      method: 'POST',
      headers: {
        ...authHeaders(),
        'Content-Type': contentType,
        'x-upsert': 'true'
      },
      body: data
    });
    if (!response.ok) throw new Error(`Supabase Storage upload failed (HTTP ${response.status}).`);
  }

  async function downloadObject(objectPath) {
    const response = await fetchImpl(objectUrl(objectPath), {
      headers: authHeaders()
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Supabase Storage download failed (HTTP ${response.status}).`);
    return Buffer.from(await response.arrayBuffer());
  }

  async function listObjects(prefix) {
    const names = [];
    let offset = 0;
    while (true) {
      const response = await fetchImpl(`${baseUrl}/storage/v1/object/list/${encodeURIComponent(bucketName)}`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prefix,
          limit: OBJECTS_PER_PAGE,
          offset,
          sortBy: { column: 'name', order: 'asc' }
        })
      });
      if (!response.ok) {
        const detail = await getErrorDetail(response);
        const message = detail ? `: ${detail}` : '';
        throw new Error(`Supabase Storage listing failed (HTTP ${response.status})${message}.`);
      }
      const entries = await response.json();
      if (!Array.isArray(entries) || entries.some((entry) => typeof entry.name !== 'string')) {
        throw new Error('Supabase Storage returned an invalid object listing.');
      }
      names.push(...entries.map((entry) => entry.name));
      if (entries.length < OBJECTS_PER_PAGE) return names;
      offset += entries.length;
    }
  }

  function authHeaders() {
    return { apikey: key, Authorization: `Bearer ${key}` };
  }

  function objectUrl(objectPath) {
    const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
    return `${baseUrl}/storage/v1/object/${encodeURIComponent(bucketName)}/${encodedPath}`;
  }

  return {
    isRemote: remote,
    saveAdOrder,
    readAdOrder,
    listAdOrders,
    saveCreative,
    readCreative
  };
}

async function getErrorDetail(response) {
  const text = await response.text();
  if (!text) return '';
  try {
    const body = JSON.parse(text);
    const detail = [body.message, body.error].find((value) => typeof value === 'string' && value.trim());
    return detail ? detail.replace(/[\r\n\t]+/g, ' ').slice(0, 200) : '';
  } catch (error) {
    if (error instanceof SyntaxError) return '';
    throw error;
  }
}

async function readLocalFile(filename) {
  try { return await fs.readFile(filename); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function validateCreativePath(id, name) {
  if (!ORDER_ID_PATTERN.test(id) || !CREATIVE_NAME_PATTERN.test(name)) {
    throw new Error('Invalid ad creative path.');
  }
}

module.exports = { createAdStorage };

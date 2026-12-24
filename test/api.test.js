const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khmer-shop-test-'));
process.env.ADMIN_PASSWORD = 'test-admin-password';
process.env.SESSION_SECRET = 'test-session-secret-not-for-production';
process.env.DATABASE_PATH = path.join(tempDir, 'shop.db');
process.env.UPLOAD_DIR = path.join(tempDir, 'uploads');
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;

const { app, db } = require('../server');
let server;
let baseUrl;
let cookie;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function request(url, options = {}) {
  const headers = { Accept: 'application/json', ...options.headers };
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${baseUrl}${url}`, { ...options, headers });
  const body = response.status === 204 ? null : await response.json();
  return { response, body };
}

test('admin session, product management, and order inventory transaction', async (t) => {
  await t.test('serves the storefront and admin interface', async () => {
    const storefront = await fetch(`${baseUrl}/`);
    const admin = await fetch(`${baseUrl}/admin.html`);
    assert.equal(storefront.status, 200);
    assert.match(await storefront.text(), /id="products"/);
    assert.equal(admin.status, 200);
    assert.match(await admin.text(), /id="login-form"/);
  });

  await t.test('protects management endpoints and authenticates admin', async () => {
    const denied = await request('/api/admin/orders');
    assert.equal(denied.response.status, 401);

    const login = await request('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: process.env.ADMIN_PASSWORD })
    });
    assert.equal(login.response.status, 200);
    cookie = login.response.headers.get('set-cookie').split(';')[0];
  });

  let productId;
  await t.test('creates and lists a product with category and sale price', async () => {
    const created = await request('/api/admin/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test item',
        description: '',
        category: 'សាកល្បង',
        priceRiel: 5000,
        oldPriceRiel: 6000,
        stock: 4
      })
    });
    assert.equal(created.response.status, 201);
    productId = created.body.id;
    const products = await request('/api/products');
    assert.equal(products.body[0].category, 'សាកល្បង');
    assert.equal(products.body[0].oldPriceRiel, 6000);
  });

  await t.test('rejects an image whose content does not match its declared MIME type', async () => {
    const form = new FormData();
    form.append('image', new Blob([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    ], { type: 'image/jpeg' }), 'fake.jpg');
    const result = await request(`/api/admin/products/${productId}/image`, {
      method: 'POST',
      body: form
    });
    assert.equal(result.response.status, 400);
  });

  await t.test('calculates totals server-side and decrements stock transactionally', async () => {
    const order = await request('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Customer',
        phone: '012345678',
        address: 'Phnom Penh',
        items: [{ productId, quantity: 2 }]
      })
    });
    assert.equal(order.response.status, 201);
    assert.equal(order.body.totalRiel, 10000);
    assert.equal(order.body.status, 'pending');
    assert.equal((await request('/api/products')).body[0].stock, 2);

    const rejected = await request('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Customer',
        phone: '012345678',
        address: 'Phnom Penh',
        items: [{ productId, quantity: 3 }]
      })
    });
    assert.equal(rejected.response.status, 409);
    assert.equal((await request('/api/products')).body[0].stock, 2);
  });

  await t.test('prevents admin from marking unpaid orders as paid and restores stock on cancellation', async () => {
    const paid = await request('/api/admin/orders/1/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'paid' })
    });
    assert.equal(paid.response.status, 409);

    const cancelled = await request('/api/admin/orders/1/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled' })
    });
    assert.equal(cancelled.response.status, 200);
    assert.equal((await request('/api/products')).body[0].stock, 4);
  });
});

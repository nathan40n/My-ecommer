require('dotenv').config();

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const Database = require('better-sqlite3');
const session = require('express-session');
const helmet = require('helmet');
const multer = require('multer');

for (const name of ['ADMIN_PASSWORD', 'SESSION_SECRET']) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
}

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DB_PATH = path.resolve(process.env.DATABASE_PATH || './data/shop.db');
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(PUBLIC_DIR, 'uploads'));
const MAX_IMAGE_SIZE = 3 * 1024 * 1024;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 5;

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'ផ្សេងៗ',
    price_riel INTEGER NOT NULL CHECK (price_riel >= 0),
    old_price_riel INTEGER CHECK (old_price_riel IS NULL OR old_price_riel >= 0),
    stock INTEGER NOT NULL CHECK (stock >= 0),
    image_url TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT NOT NULL,
    total_riel INTEGER NOT NULL CHECK (total_riel >= 0),
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    product_name TEXT NOT NULL,
    unit_price_riel INTEGER NOT NULL CHECK (unit_price_riel >= 0),
    quantity INTEGER NOT NULL CHECK (quantity > 0)
  );
`);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

app.disable('x-powered-by');
if (process.env.NODE_ENV === 'production' && process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1);
}
app.use(helmet());
app.use(express.json({ limit: '100kb' }));
app.use(session({
  name: 'shop_admin',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 8 * 60 * 60 * 1000
  }
}));
app.use('/uploads', express.static(UPLOAD_DIR, {
  dotfiles: 'deny',
  index: false,
  maxAge: '1d'
}));
app.use(express.static(PUBLIC_DIR, { index: 'index.html' }));

const loginFailures = new Map();
const adminPasswordHash = crypto.createHash('sha256').update(process.env.ADMIN_PASSWORD).digest();

function requireAdmin(req, res, next) {
  if (req.session.isAdmin) return next();
  return res.status(401).json({ error: 'ត្រូវចូលគណនីអ្នកគ្រប់គ្រងជាមុន' });
}

function parseId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'លេខសម្គាល់មិនត្រឹមត្រូវ');
  return id;
}

function validateProduct(body) {
  const {
    name,
    description = '',
    category = 'ផ្សេងៗ',
    priceRiel,
    oldPriceRiel = null,
    stock
  } = body || {};

  if (typeof name !== 'string' || !name.trim() || name.length > 200) {
    throw new HttpError(400, 'ឈ្មោះទំនិញមិនត្រឹមត្រូវ');
  }
  if (typeof description !== 'string' || description.length > 10000) {
    throw new HttpError(400, 'ការពិពណ៌នាមិនត្រឹមត្រូវ');
  }
  if (typeof category !== 'string' || !category.trim() || category.length > 80) {
    throw new HttpError(400, 'ប្រភេទទំនិញមិនត្រឹមត្រូវ');
  }
  if (!Number.isSafeInteger(priceRiel) || priceRiel < 0) {
    throw new HttpError(400, 'តម្លៃជារៀលមិនត្រឹមត្រូវ');
  }
  if (oldPriceRiel !== null &&
      (!Number.isSafeInteger(oldPriceRiel) || oldPriceRiel <= priceRiel)) {
    throw new HttpError(400, 'តម្លៃចាស់ត្រូវតែខ្ពស់ជាងតម្លៃបច្ចុប្បន្ន');
  }
  if (!Number.isSafeInteger(stock) || stock < 0) {
    throw new HttpError(400, 'ចំនួនស្តុកមិនត្រឹមត្រូវ');
  }
  return {
    name: name.trim(),
    description,
    category: category.trim(),
    priceRiel,
    oldPriceRiel,
    stock
  };
}

app.post('/api/admin/login', (req, res, next) => {
  const ip = req.ip;
  const now = Date.now();

  for (const [key, record] of loginFailures) {
    if (now - record.windowStarted >= LOGIN_WINDOW_MS) loginFailures.delete(key);
  }
  while (loginFailures.size > 10000) loginFailures.delete(loginFailures.keys().next().value);

  let record = loginFailures.get(ip);
  if (!record || now - record.windowStarted >= LOGIN_WINDOW_MS) {
    record = { count: 0, windowStarted: now, blockedUntil: 0 };
    loginFailures.set(ip, record);
  }
  if (record.blockedUntil > now) {
    res.set('Retry-After', String(Math.ceil((record.blockedUntil - now) / 1000)));
    return res.status(429).json({ error: 'សូមរង់ចាំ មុនពេលសាកល្បងម្ដងទៀត' });
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const submittedHash = crypto.createHash('sha256').update(password).digest();
  if (!crypto.timingSafeEqual(submittedHash, adminPasswordHash)) {
    record.count += 1;
    if (record.count >= MAX_LOGIN_FAILURES) record.blockedUntil = now + LOGIN_WINDOW_MS;
    return res.status(401).json({ error: 'ពាក្យសម្ងាត់មិនត្រឹមត្រូវ' });
  }

  loginFailures.delete(ip);
  req.session.regenerate((error) => {
    if (error) return next(error);
    req.session.isAdmin = true;
    return req.session.save((saveError) => {
      if (saveError) return next(saveError);
      return res.json({ message: 'ចូលគណនីបានជោគជ័យ' });
    });
  });
});

app.post('/api/admin/logout', requireAdmin, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('shop_admin');
    return res.json({ message: 'បានចាកចេញ' });
  });
});

const productColumns = `
  id, name, description, category, price_riel AS priceRiel,
  old_price_riel AS oldPriceRiel, stock, image_url AS imageUrl
`;

app.get('/api/products', (_req, res) => {
  res.json(db.prepare(`SELECT ${productColumns} FROM products ORDER BY id DESC`).all());
});

app.post('/api/admin/products', requireAdmin, (req, res) => {
  const product = validateProduct(req.body);
  const result = db.prepare(`
    INSERT INTO products (name, description, category, price_riel, old_price_riel, stock)
    VALUES (@name, @description, @category, @priceRiel, @oldPriceRiel, @stock)
  `).run(product);
  res.status(201).json({ id: Number(result.lastInsertRowid), ...product });
});

app.put('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const product = validateProduct(req.body);
  const result = db.prepare(`
    UPDATE products SET name = @name, description = @description, category = @category,
      price_riel = @priceRiel, old_price_riel = @oldPriceRiel, stock = @stock
    WHERE id = @id
  `).run({ ...product, id });
  if (!result.changes) throw new HttpError(404, 'រកមិនឃើញទំនិញ');
  res.json({ id, ...product });
});

app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const product = db.prepare('SELECT image_url FROM products WHERE id = ?').get(id);
  if (!product) throw new HttpError(404, 'រកមិនឃើញទំនិញ');

  try {
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      throw new HttpError(409, 'មិនអាចលុបទំនិញដែលមានក្នុងប្រវត្តិកុម្ម៉ង់បានទេ');
    }
    throw error;
  }

  if (product.image_url) removeUploadedFile(product.image_url);
  res.status(204).end();
});

const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, UPLOAD_DIR),
    filename: (_req, file, callback) => {
      const extension = {
        'image/jpeg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp'
      }[file.mimetype];
      callback(null, `${crypto.randomUUID()}${extension}`);
    }
  }),
  limits: { fileSize: MAX_IMAGE_SIZE, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      return callback(new HttpError(400, 'អនុញ្ញាតតែ JPG, PNG ឬ WEBP ប៉ុណ្ណោះ'));
    }
    callback(null, true);
  }
});

function imageMatchesMime(buffer, mimeType) {
  const jpeg = buffer.length >= 3 && buffer[0] === 0xff &&
    buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png = buffer.length >= 8 && buffer.subarray(0, 8).equals(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  );
  const webp = buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP';
  return (mimeType === 'image/jpeg' && jpeg) ||
    (mimeType === 'image/png' && png) ||
    (mimeType === 'image/webp' && webp);
}

function removeUploadedFile(imageUrl) {
  if (typeof imageUrl !== 'string' || !imageUrl.startsWith('/uploads/')) return;
  fs.rm(path.join(UPLOAD_DIR, path.basename(imageUrl)), { force: true }, (error) => {
    if (error) console.error('Could not remove product image:', error.message);
  });
}

app.post('/api/admin/products/:id/image', requireAdmin, upload.single('image'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'សូមជ្រើសរើសរូបភាព');
  const id = parseId(req.params.id);
  const filePath = req.file.path;
  const image = await fs.promises.readFile(filePath);

  if (!imageMatchesMime(image, req.file.mimetype)) {
    await fs.promises.rm(filePath, { force: true });
    throw new HttpError(400, 'ឯកសារមិនមែនជារូបភាព JPG, PNG ឬ WEBP ត្រឹមត្រូវទេ');
  }

  const previous = db.prepare('SELECT image_url FROM products WHERE id = ?').get(id);
  if (!previous) {
    await fs.promises.rm(filePath, { force: true });
    throw new HttpError(404, 'រកមិនឃើញទំនិញ');
  }

  const imageUrl = `/uploads/${path.basename(filePath)}`;
  db.prepare('UPDATE products SET image_url = ? WHERE id = ?').run(imageUrl, id);
  if (previous.image_url) removeUploadedFile(previous.image_url);
  res.json({ id, imageUrl });
});

async function notifyTelegramOfOrder(order) {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chatId } = process.env;
  if (!token && !chatId) return;
  if (!token || !chatId) throw new Error('Both Telegram notification environment variables are required');

  const text = [
    `កុម្ម៉ង់ថ្មី #${order.orderId}`,
    `អតិថិជន: ${order.customerName}`,
    `សរុប: ${order.totalRiel.toLocaleString('en-US')} KHR`
  ].join('\n');
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error(`Telegram API returned HTTP ${response.status}`);
}

app.post('/api/orders', (req, res) => {
  const { customerName, phone, address, items } = req.body || {};
  if (typeof customerName !== 'string' || !customerName.trim() || customerName.length > 200 ||
      typeof phone !== 'string' || !phone.trim() || phone.length > 40 ||
      typeof address !== 'string' || !address.trim() || address.length > 2000) {
    throw new HttpError(400, 'ព័ត៌មានអតិថិជនមិនត្រឹមត្រូវ');
  }
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new HttpError(400, 'បញ្ជីទំនិញមិនត្រឹមត្រូវ');
  }

  const quantities = new Map();
  for (const item of items) {
    if (!Number.isSafeInteger(item?.productId) || item.productId < 1 ||
        !Number.isSafeInteger(item?.quantity) || item.quantity < 1) {
      throw new HttpError(400, 'លេខទំនិញ ឬចំនួនមិនត្រឹមត្រូវ');
    }
    const quantity = (quantities.get(item.productId) || 0) + item.quantity;
    if (!Number.isSafeInteger(quantity)) throw new HttpError(400, 'ចំនួនទំនិញធំពេក');
    quantities.set(item.productId, quantity);
  }

  const createOrder = db.transaction(() => {
    const orderItems = [];
    let totalRiel = 0;
    for (const [productId, quantity] of quantities) {
      const product = db.prepare(
        'SELECT id, name, price_riel, stock FROM products WHERE id = ?'
      ).get(productId);
      if (!product) throw new HttpError(404, `រកមិនឃើញទំនិញលេខ ${productId}`);
      if (product.stock < quantity) throw new HttpError(409, `ស្តុកទំនិញ "${product.name}" មិនគ្រប់គ្រាន់`);
      const lineTotal = product.price_riel * quantity;
      if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(totalRiel + lineTotal)) {
        throw new HttpError(400, 'តម្លៃសរុបធំពេក');
      }
      totalRiel += lineTotal;
      orderItems.push({ product, quantity });
    }

    const order = db.prepare(`
      INSERT INTO orders (customer_name, phone, address, total_riel, status)
      VALUES (?, ?, ?, ?, 'pending')
    `).run(customerName.trim(), phone.trim(), address.trim(), totalRiel);
    const orderId = Number(order.lastInsertRowid);
    const addItem = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price_riel, quantity)
      VALUES (?, ?, ?, ?, ?)
    `);
    const reduceStock = db.prepare(
      'UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?'
    );

    for (const { product, quantity } of orderItems) {
      addItem.run(orderId, product.id, product.name, product.price_riel, quantity);
      if (!reduceStock.run(quantity, product.id, quantity).changes) {
        throw new HttpError(409, `ស្តុកទំនិញ "${product.name}" មិនគ្រប់គ្រាន់`);
      }
    }
    return { orderId, totalRiel, customerName: customerName.trim() };
  });

  const order = createOrder();
  notifyTelegramOfOrder(order).catch((error) => {
    console.error('Order was created, but Telegram notification failed:', error.message);
  });
  res.status(201).json({ orderId: order.orderId, totalRiel: order.totalRiel, status: 'pending' });
});

app.get('/api/admin/orders', requireAdmin, (_req, res) => {
  const orders = db.prepare(`
    SELECT id, customer_name AS customer_name, phone, address,
      total_riel AS totalRiel, status, created_at
    FROM orders ORDER BY id DESC
  `).all();
  const getItems = db.prepare(`
    SELECT product_id AS productId, product_name AS productName,
      unit_price_riel AS unitPriceRiel, quantity
    FROM order_items WHERE order_id = ?
  `);
  res.json(orders.map((order) => ({ ...order, items: getItems.all(order.id) })));
});

const allowedTransitions = {
  pending: new Set(['cancelled']),
  paid: new Set(['shipped', 'cancelled']),
  shipped: new Set(['delivered']),
  delivered: new Set(),
  cancelled: new Set()
};

app.patch('/api/admin/orders/:id/status', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const { status } = req.body || {};
  const updateStatus = db.transaction(() => {
    const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(id);
    if (!order) throw new HttpError(404, 'រកមិនឃើញកុម្ម៉ង់');
    if (!allowedTransitions[order.status]?.has(status)) {
      throw new HttpError(409, 'មិនអាចប្តូរទៅស្ថានភាពនេះបានទេ');
    }
    if (status === 'cancelled') {
      const items = db.prepare(
        'SELECT product_id, quantity FROM order_items WHERE order_id = ?'
      ).all(id);
      const restoreStock = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?');
      for (const item of items) restoreStock.run(item.quantity, item.product_id);
    }
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
    return status;
  });
  res.json({ id, status: updateStatus() });
});

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? 'រូបភាពមិនអាចធំជាង 3 MB' : 'ការបង្ហោះរូបភាពមិនត្រឹមត្រូវ'
    });
  }
  const status = error.status || 500;
  if (status === 500) console.error(error);
  return res.status(status).json({
    error: status === 500 ? 'មានបញ្ហាម៉ាស៊ីនមេ' : error.message
  });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
}

module.exports = { app, db };

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'recurrente.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

/* ==================== Base de datos SQLite ==================== */
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

/* ==================== Registro en vivo de eventos SQLite (SSE) ==================== */
const sseClients = new Set();
const dbEvents = [];
const MAX_DB_EVENTS = 80;
let dbEventSeq = 0;

function notifyDbChange(action, table, summary, record = null) {
  const evt = {
    id: ++dbEventSeq,
    timestamp: new Date().toISOString(),
    action,
    table,
    summary,
    record
  };
  dbEvents.push(evt);
  if (dbEvents.length > MAX_DB_EVENTS) dbEvents.shift();

  console.log(`[SQLite] ${evt.timestamp} | ${action} ${table} | ${summary}`);

  if (sseClients.size > 0) {
    const chunk = `event: db-change\ndata: ${JSON.stringify(evt)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(chunk);
      } catch {
        sseClients.delete(client);
      }
    }
  }
}

function getDbSnapshot() {
  const subscriptions = db.prepare('SELECT * FROM subscriptions ORDER BY updated_at DESC, name ASC').all();
  const payments = db.prepare('SELECT * FROM payments ORDER BY created_at DESC, paid_at DESC LIMIT 200').all();
  const settings = db.prepare('SELECT * FROM settings ORDER BY key ASC').all();
  const exchange_rates = db.prepare('SELECT * FROM exchange_rates ORDER BY fetched_at DESC').all();
  return {
    database: path.basename(DB_PATH),
    db_path: DB_PATH,
    timestamp: new Date().toISOString(),
    counts: {
      subscriptions: subscriptions.length,
      payments: payments.length,
      settings: settings.length,
      exchange_rates: exchange_rates.length
    },
    tables: { subscriptions, payments, settings, exchange_rates },
    recent_events: dbEvents.slice(-50).reverse()
  };
}

db.exec(`
  CREATE TABLE IF NOT EXISTS subscriptions (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL CHECK (length(trim(name)) > 0),
    category      TEXT NOT NULL DEFAULT 'Otros',
    amount        REAL NOT NULL CHECK (amount >= 0),
    currency      TEXT NOT NULL DEFAULT 'MXN' CHECK (currency IN ('MXN','USD','EUR')),
    billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('weekly','monthly','quarterly','yearly')),
    next_payment  TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
    notes         TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS payments (
    id              TEXT PRIMARY KEY,
    subscription_id TEXT REFERENCES subscriptions(id) ON DELETE CASCADE,
    sub_name        TEXT NOT NULL,
    category        TEXT NOT NULL DEFAULT 'Otros',
    amount          REAL NOT NULL CHECK (amount >= 0),
    currency        TEXT NOT NULL DEFAULT 'MXN' CHECK (currency IN ('MXN','USD','EUR')),
    paid_at         TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS exchange_rates (
    base       TEXT PRIMARY KEY,
    rates_json TEXT NOT NULL,
    source     TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_subs_next ON subscriptions (next_payment);
  CREATE INDEX IF NOT EXISTS idx_pays_date ON payments (paid_at DESC);
  CREATE INDEX IF NOT EXISTS idx_pays_sub  ON payments (subscription_id);
`);

/* ==================== Utilidades de fecha y negocio ==================== */
const VALID_CURRENCIES = new Set(['MXN', 'USD', 'EUR']);
const VALID_CYCLES = new Set(['weekly', 'monthly', 'quarterly', 'yearly']);
const VALID_STATUS = new Set(['active', 'paused']);
const VALID_CATEGORIES = new Set([
  'Streaming', 'Música', 'Software', 'Nube', 'Juegos', 'Salud', 'Servicios', 'Educación', 'Otros'
]);

const FALLBACK_RATES = {
  MXN: { MXN: 1, USD: 0.05, EUR: 0.046 },
  USD: { MXN: 20.0, USD: 1, EUR: 0.92 },
  EUR: { MXN: 21.7, USD: 1.09, EUR: 1 }
};

function todayISO() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function shiftDays(isoDate, days) {
  const d = new Date(isoDate + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addCycle(isoDate, cycle) {
  const [y, m, day] = isoDate.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, day, 12, 0, 0));
  if (cycle === 'weekly') {
    d.setUTCDate(d.getUTCDate() + 7);
  } else {
    const months = cycle === 'monthly' ? 1 : cycle === 'quarterly' ? 3 : 12;
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const maxDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, maxDay));
  }
  return d.toISOString().slice(0, 10);
}

function isValidISODate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
}

/* ==================== Datos iniciales realistas ==================== */
const DEFAULT_SETTINGS = {
  base_currency: 'MXN',
  monthly_budget: 2500,
  alert_days: 5,
  notifications_enabled: false
};

function ensureDefaultSettings() {
  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    stmt.run(k, JSON.stringify(v));
  }
}

function getSettings() {
  ensureDefaultSettings();
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    try { out[r.key] = JSON.parse(r.value); } catch { out[r.key] = r.value; }
  }
  return out;
}

function saveSettings(patch) {
  ensureDefaultSettings();
  const cur = getSettings();
  const next = {
    base_currency: VALID_CURRENCIES.has(patch.base_currency) ? patch.base_currency : cur.base_currency,
    monthly_budget: Number.isFinite(Number(patch.monthly_budget)) && Number(patch.monthly_budget) >= 0
      ? Number(patch.monthly_budget) : cur.monthly_budget,
    alert_days: Number.isFinite(Number(patch.alert_days)) && Number(patch.alert_days) >= 1 && Number(patch.alert_days) <= 30
      ? Math.round(Number(patch.alert_days)) : cur.alert_days,
    notifications_enabled: typeof patch.notifications_enabled === 'boolean'
      ? patch.notifications_enabled : cur.notifications_enabled
  };
  const upsert = db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `);
  for (const [k, v] of Object.entries(next)) {
    upsert.run(k, JSON.stringify(v));
  }
  return next;
}

function seedSampleData(force = false) {
  ensureDefaultSettings();
  const count = db.prepare('SELECT COUNT(*) AS c FROM subscriptions').get().c;
  if (count > 0 && !force) return false;
  if (force) {
    db.exec('DELETE FROM payments; DELETE FROM subscriptions;');
  }
  const base = todayISO();
  const sampleSubs = [
    {
      id: 'sub-spotify-duo',
      name: 'Spotify Duo',
      category: 'Música',
      amount: 169.00,
      currency: 'MXN',
      billing_cycle: 'monthly',
      next_payment: shiftDays(base, 2),
      status: 'active',
      notes: 'Plan compartido familiar · cargo automático'
    },
    {
      id: 'sub-netflix-estandar',
      name: 'Netflix Estándar',
      category: 'Streaming',
      amount: 219.00,
      currency: 'MXN',
      billing_cycle: 'monthly',
      next_payment: shiftDays(base, 5),
      status: 'active',
      notes: 'Full HD sin anuncios'
    },
    {
      id: 'sub-icloud-200',
      name: 'iCloud+ 200 GB',
      category: 'Nube',
      amount: 49.00,
      currency: 'MXN',
      billing_cycle: 'monthly',
      next_payment: shiftDays(base, 9),
      status: 'active',
      notes: 'Respaldo de fotos y dispositivos'
    },
    {
      id: 'sub-github-copilot',
      name: 'GitHub Copilot Pro',
      category: 'Software',
      amount: 10.00,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_payment: shiftDays(base, 12),
      status: 'active',
      notes: 'Facturado en dólares con tarjeta digital'
    },
    {
      id: 'sub-smartfit',
      name: 'Smart Fit Plan Black',
      category: 'Salud',
      amount: 599.00,
      currency: 'MXN',
      billing_cycle: 'monthly',
      next_payment: shiftDays(base, 16),
      status: 'active',
      notes: 'Domiciliado los días de corte mensual'
    },
    {
      id: 'sub-chatgpt-plus',
      name: 'ChatGPT Plus',
      category: 'Software',
      amount: 20.00,
      currency: 'USD',
      billing_cycle: 'monthly',
      next_payment: shiftDays(base, 21),
      status: 'active',
      notes: 'Herramienta de estudio y desarrollo'
    },
    {
      id: 'sub-prime-anual',
      name: 'Amazon Prime',
      category: 'Servicios',
      amount: 899.00,
      currency: 'MXN',
      billing_cycle: 'yearly',
      next_payment: shiftDays(base, 64),
      status: 'active',
      notes: 'Renovación anual con Prime Video incluido'
    },
    {
      id: 'sub-gamepass',
      name: 'Xbox Game Pass',
      category: 'Juegos',
      amount: 249.00,
      currency: 'MXN',
      billing_cycle: 'monthly',
      next_payment: shiftDays(base, 18),
      status: 'paused',
      notes: 'Pausada durante periodo de exámenes'
    }
  ];

  const insSub = db.prepare(`
    INSERT INTO subscriptions (id, name, category, amount, currency, billing_cycle, next_payment, status, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insPay = db.prepare(`
    INSERT INTO payments (id, subscription_id, sub_name, category, amount, currency, paid_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const s of sampleSubs) {
    insSub.run(s.id, s.name, s.category, s.amount, s.currency, s.billing_cycle, s.next_payment, s.status, s.notes);
  }

  // Generar historial realista de los últimos 4 meses para analítica real
  const monthlySubs = sampleSubs.filter(s => s.status === 'active' && s.billing_cycle === 'monthly');
  for (let monthsAgo = 1; monthsAgo <= 4; monthsAgo++) {
    for (const s of monthlySubs) {
      // Simular que ChatGPT Plus se contrató hace 2 meses para dar variación real en la tendencia
      if (s.id === 'sub-chatgpt-plus' && monthsAgo > 2) continue;
      if (s.id === 'sub-github-copilot' && monthsAgo > 3) continue;
      const payDate = shiftDays(s.next_payment, -30 * monthsAgo);
      insPay.run(
        `pay-${s.id}-m${monthsAgo}`,
        s.id,
        s.name,
        s.category,
        s.amount,
        s.currency,
        payDate
      );
    }
  }
  // Un pago reciente este mes
  insPay.run('pay-icloud-cur', 'sub-icloud-200', 'iCloud+ 200 GB', 'Nube', 49.00, 'MXN', base);
  return true;
}

seedSampleData(false);

/* ==================== API externa de tipos de cambio ==================== */
async function getExchangeRates(baseCurrency) {
  const base = VALID_CURRENCIES.has(baseCurrency) ? baseCurrency : 'MXN';
  const cached = db.prepare('SELECT * FROM exchange_rates WHERE base = ?').get(base);
  const now = Date.now();
  const ONE_HOUR = 3600 * 1000;

  if (cached && (now - Date.parse(cached.fetched_at)) < ONE_HOUR) {
    return {
      base,
      rates: JSON.parse(cached.rates_json),
      source: cached.source,
      fetched_at: cached.fetched_at,
      cached: true
    };
  }

  // 1) Intentar ExchangeRate-API (open.er-api.com, gratuita sin clave, soporta MXN/USD/EUR)
  const providers = [
    {
      name: 'open.er-api.com',
      url: `https://open.er-api.com/v6/latest/${base}`,
      extract: (json) => json && json.rates ? {
        MXN: Number(json.rates.MXN),
        USD: Number(json.rates.USD),
        EUR: Number(json.rates.EUR)
      } : null
    },
    {
      name: 'api.frankfurter.app',
      url: `https://api.frankfurter.app/latest?from=${base}&to=MXN,USD,EUR`,
      extract: (json) => json && json.rates ? {
        MXN: base === 'MXN' ? 1 : Number(json.rates.MXN),
        USD: base === 'USD' ? 1 : Number(json.rates.USD),
        EUR: base === 'EUR' ? 1 : Number(json.rates.EUR)
      } : null
    }
  ];

  for (const p of providers) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(p.url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      const rates = p.extract(json);
      if (rates && Number.isFinite(rates.MXN) && Number.isFinite(rates.USD) && Number.isFinite(rates.EUR)) {
        const fetchedAt = new Date().toISOString();
        db.prepare(`
          INSERT INTO exchange_rates (base, rates_json, source, fetched_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(base) DO UPDATE SET rates_json = excluded.rates_json, source = excluded.source, fetched_at = excluded.fetched_at
        `).run(base, JSON.stringify(rates), p.name, fetchedAt);
        notifyDbChange('UPSERT', 'exchange_rates', `Tasas base ${base} desde ${p.name}`, { base, rates, source: p.name });
        return { base, rates, source: p.name, fetched_at: fetchedAt, cached: false };
      }
    } catch {
      // Probar siguiente proveedor
    }
  }

  // Respaldo si no hay internet: usar última caché aunque sea vieja, o tabla de respaldo
  if (cached) {
    return {
      base,
      rates: JSON.parse(cached.rates_json),
      source: `${cached.source} (caché local)`,
      fetched_at: cached.fetched_at,
      cached: true,
      stale: true
    };
  }
  return {
    base,
    rates: FALLBACK_RATES[base],
    source: 'referencia local offline',
    fetched_at: new Date().toISOString(),
    cached: true,
    stale: true
  };
}

/* ==================== Validación CRUD ==================== */
function validateSubscription(body, isUpdate = false) {
  if (!body || typeof body !== 'object') return { error: 'Cuerpo JSON inválido.' };
  const name = String(body.name ?? '').trim();
  if (!name || name.length > 80) return { error: 'El nombre es obligatorio (máximo 80 caracteres).' };
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) return { error: 'El monto debe ser un número válido mayor o igual a 0.' };
  const currency = VALID_CURRENCIES.has(body.currency) ? body.currency : 'MXN';
  const billing_cycle = VALID_CYCLES.has(body.billing_cycle) ? body.billing_cycle : 'monthly';
  const next_payment = String(body.next_payment ?? '').trim();
  if (!isValidISODate(next_payment)) return { error: 'La fecha del próximo cobro debe tener formato AAAA-MM-DD.' };
  const category = VALID_CATEGORIES.has(body.category) ? body.category : 'Otros';
  const status = VALID_STATUS.has(body.status) ? body.status : 'active';
  const notes = body.notes ? String(body.notes).trim().slice(0, 240) : null;
  const id = body.id && typeof body.id === 'string' && body.id.length <= 64
    ? body.id
    : (isUpdate ? null : crypto.randomUUID());

  return {
    data: { id, name, category, amount: Math.round(amount * 100) / 100, currency, billing_cycle, next_payment, status, notes }
  };
}

function listSubscriptions() {
  return db.prepare('SELECT * FROM subscriptions ORDER BY status ASC, next_payment ASC, name ASC').all();
}

function listPayments() {
  return db.prepare(`
    SELECT p.id, p.subscription_id, COALESCE(s.name, p.sub_name) AS name,
           COALESCE(s.category, p.category) AS category, p.amount, p.currency, p.paid_at, p.created_at
    FROM payments p
    LEFT JOIN subscriptions s ON s.id = p.subscription_id
    ORDER BY p.paid_at DESC, p.created_at DESC
    LIMIT 200
  `).all();
}

function upsertSubscription(sub) {
  db.prepare(`
    INSERT INTO subscriptions (id, name, category, amount, currency, billing_cycle, next_payment, status, notes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      amount = excluded.amount,
      currency = excluded.currency,
      billing_cycle = excluded.billing_cycle,
      next_payment = excluded.next_payment,
      status = excluded.status,
      notes = excluded.notes,
      updated_at = datetime('now')
  `).run(sub.id, sub.name, sub.category, sub.amount, sub.currency, sub.billing_cycle, sub.next_payment, sub.status, sub.notes);
  return db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(sub.id);
}

function registerPayment(subId, customDate, paymentId) {
  const sub = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(subId);
  if (!sub) return null;
  const paidAt = isValidISODate(customDate) ? customDate : todayISO();
  const nextDate = addCycle(sub.next_payment, sub.billing_cycle);
  const pid = paymentId && typeof paymentId === 'string' ? paymentId : crypto.randomUUID();

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT OR REPLACE INTO payments (id, subscription_id, sub_name, category, amount, currency, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(pid, sub.id, sub.name, sub.category, sub.amount, sub.currency, paidAt);
    db.prepare(`
      UPDATE subscriptions SET next_payment = ?, updated_at = datetime('now') WHERE id = ?
    `).run(nextDate, sub.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return {
    payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(pid),
    subscription: db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(sub.id)
  };
}

/* ==================== Utilidades HTTP ==================== */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp'
};

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function sendJSON(res, status, data) {
  const payload = JSON.stringify(data);
  setSecurityHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        req.destroy();
        reject(new Error('Payload demasiado grande'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch {
        reject(new Error('JSON mal formado'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : (pathname === '/db' || pathname === '/db/') ? '/db-viewer.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch { return sendJSON(res, 400, { error: 'Ruta inválida' }); }
  const safePath = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(ROOT, safePath);

  // Bloquear acceso fuera del proyecto, archivos privados, bases de datos y scripts internos
  const blocked = ['.db', '.db-wal', '.db-shm', '.sql', '.env'];
  const baseName = path.basename(fullPath);
  if (!fullPath.startsWith(ROOT) ||
      safePath.includes('data' + path.sep) ||
      safePath.includes('.taste-skill') ||
      baseName === 'server.js' ||
      baseName === 'test-api.js' ||
      baseName === 'package.json' ||
      blocked.some(ext => baseName.endsWith(ext))) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = baseName === 'manifest.json'
      ? 'application/manifest+json; charset=utf-8'
      : (MIME[ext] || 'application/octet-stream');
    const headers = { 'Content-Type': contentType };

    // Service Worker, manifest y visor SQLite siempre frescos
    if (baseName === 'sw.js') {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
      headers['Service-Worker-Allowed'] = '/';
    } else if (baseName === 'db-viewer.html') {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    } else if (baseName === 'manifest.json' || ext === '.html') {
      headers['Cache-Control'] = 'no-cache';
    } else {
      headers['Cache-Control'] = 'public, max-age=300';
    }

    setSecurityHeaders(res);
    res.writeHead(200, headers);
    fs.createReadStream(fullPath).pipe(res);
  });
}

/* ==================== Enrutador REST API ==================== */
async function handleAPI(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method;

  // CORS para pruebas o frontend desacoplado
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    if (method === 'GET' && pathname === '/api/health') {
      const subCount = db.prepare('SELECT COUNT(*) AS c FROM subscriptions').get().c;
      const payCount = db.prepare('SELECT COUNT(*) AS c FROM payments').get().c;
      return sendJSON(res, 200, {
        status: 'ok',
        service: 'recurrente-api',
        version: '2.0.0',
        database: 'sqlite',
        subscriptions: subCount,
        payments: payCount,
        timestamp: new Date().toISOString()
      });
    }

    if (method === 'GET' && pathname === '/api/db/snapshot') {
      return sendJSON(res, 200, getDbSnapshot());
    }

    if (method === 'GET' && pathname === '/api/db/stream') {
      setSecurityHeaders(res);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);
      sseClients.add(res);
      const heartbeat = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(heartbeat);
          sseClients.delete(res);
        }
      }, 25000);
      heartbeat.unref();
      req.on('close', () => {
        clearInterval(heartbeat);
        sseClients.delete(res);
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/subscriptions') {
      return sendJSON(res, 200, { data: listSubscriptions() });
    }

    if (method === 'POST' && pathname === '/api/subscriptions') {
      const body = await readBody(req);
      const { data, error } = validateSubscription(body, false);
      if (error) return sendJSON(res, 400, { error });
      const saved = upsertSubscription(data);
      notifyDbChange('INSERT', 'subscriptions', `${saved.name} · ${saved.amount} ${saved.currency} (${saved.billing_cycle})`, saved);
      return sendJSON(res, 201, { data: saved });
    }

    const subMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)$/);
    if (subMatch) {
      const id = decodeURIComponent(subMatch[1]);
      if (method === 'PUT') {
        const body = await readBody(req);
        const { data, error } = validateSubscription({ ...body, id }, true);
        if (error) return sendJSON(res, 400, { error });
        const saved = upsertSubscription(data);
        notifyDbChange('UPDATE', 'subscriptions', `${saved.name} · ${saved.amount} ${saved.currency} (${saved.status})`, saved);
        return sendJSON(res, 200, { data: saved });
      }
      if (method === 'DELETE') {
        const prev = db.prepare('SELECT id, name, amount, currency FROM subscriptions WHERE id = ?').get(id);
        const info = db.prepare('DELETE FROM subscriptions WHERE id = ?').run(id);
        if (info.changes > 0) {
          notifyDbChange('DELETE', 'subscriptions', prev ? `${prev.name} (${prev.id})` : id, prev || { id });
        }
        return sendJSON(res, 200, { deleted: info.changes > 0, id });
      }
    }

    const paySubMatch = pathname.match(/^\/api\/subscriptions\/([^/]+)\/pay$/);
    if (paySubMatch && method === 'POST') {
      const id = decodeURIComponent(paySubMatch[1]);
      const body = await readBody(req);
      const result = registerPayment(id, body.paid_at, body.payment_id);
      if (!result) return sendJSON(res, 404, { error: 'Suscripción no encontrada.' });
      notifyDbChange(
        'INSERT',
        'payments',
        `${result.payment.sub_name} · ${result.payment.amount} ${result.payment.currency} (próximo: ${result.subscription.next_payment})`,
        result.payment
      );
      return sendJSON(res, 201, { data: result });
    }

    if (method === 'GET' && pathname === '/api/payments') {
      return sendJSON(res, 200, { data: listPayments() });
    }

    const payDelMatch = pathname.match(/^\/api\/payments\/([^/]+)$/);
    if (payDelMatch && method === 'DELETE') {
      const id = decodeURIComponent(payDelMatch[1]);
      const prev = db.prepare('SELECT id, sub_name, amount, currency, paid_at FROM payments WHERE id = ?').get(id);
      const info = db.prepare('DELETE FROM payments WHERE id = ?').run(id);
      if (info.changes > 0) {
        notifyDbChange('DELETE', 'payments', prev ? `${prev.sub_name} · ${prev.amount} ${prev.currency} (${prev.paid_at})` : id, prev || { id });
      }
      return sendJSON(res, 200, { deleted: info.changes > 0, id });
    }

    if (method === 'GET' && pathname === '/api/settings') {
      return sendJSON(res, 200, { data: getSettings() });
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readBody(req);
      const saved = saveSettings(body);
      notifyDbChange('UPDATE', 'settings', `Moneda ${saved.base_currency} · Presupuesto ${saved.monthly_budget} · Alerta ${saved.alert_days}d`, saved);
      return sendJSON(res, 200, { data: saved });
    }

    if (method === 'GET' && pathname === '/api/rates') {
      const base = (searchParams.get('base') || 'MXN').toUpperCase();
      const result = await getExchangeRates(base);
      return sendJSON(res, 200, result);
    }

    if (method === 'POST' && pathname === '/api/sync') {
      const body = await readBody(req);
      const ops = Array.isArray(body.operations) ? body.operations : [];
      const results = [];

      for (const op of ops) {
        try {
          if (op.type === 'UPSERT_SUB') {
            const { data, error } = validateSubscription(op.payload, false);
            if (error) { results.push({ queueId: op.queueId, ok: false, error }); continue; }
            const saved = upsertSubscription(data);
            notifyDbChange('SYNC UPSERT', 'subscriptions', `${saved.name} · ${saved.amount} ${saved.currency}`, saved);
            results.push({ queueId: op.queueId, ok: true });
          } else if (op.type === 'DELETE_SUB') {
            const info = db.prepare('DELETE FROM subscriptions WHERE id = ?').run(op.payload.id);
            if (info.changes > 0) notifyDbChange('SYNC DELETE', 'subscriptions', String(op.payload.id), { id: op.payload.id });
            results.push({ queueId: op.queueId, ok: true });
          } else if (op.type === 'PAY_SUB') {
            const payRes = registerPayment(op.payload.subscription_id, op.payload.paid_at, op.payload.payment_id);
            if (payRes) notifyDbChange('SYNC INSERT', 'payments', `${payRes.payment.sub_name} · ${payRes.payment.amount} ${payRes.payment.currency}`, payRes.payment);
            results.push({ queueId: op.queueId, ok: true });
          } else if (op.type === 'DELETE_PAY') {
            const info = db.prepare('DELETE FROM payments WHERE id = ?').run(op.payload.id);
            if (info.changes > 0) notifyDbChange('SYNC DELETE', 'payments', String(op.payload.id), { id: op.payload.id });
            results.push({ queueId: op.queueId, ok: true });
          } else if (op.type === 'UPDATE_SETTINGS') {
            const saved = saveSettings(op.payload || {});
            notifyDbChange('SYNC UPDATE', 'settings', `Moneda ${saved.base_currency} · Presupuesto ${saved.monthly_budget}`, saved);
            results.push({ queueId: op.queueId, ok: true });
          } else {
            results.push({ queueId: op.queueId, ok: false, error: 'Operación desconocida' });
          }
        } catch (err) {
          results.push({ queueId: op.queueId, ok: false, error: err.message });
        }
      }

      return sendJSON(res, 200, {
        processed: results.length,
        results,
        snapshot: {
          subscriptions: listSubscriptions(),
          payments: listPayments(),
          settings: getSettings()
        },
        synced_at: new Date().toISOString()
      });
    }

    if (method === 'GET' && pathname === '/api/export') {
      const format = (searchParams.get('format') || 'json').toLowerCase();
      const subs = listSubscriptions();
      const pays = listPayments();
      const settings = getSettings();

      if (format === 'csv') {
        const header = 'Nombre,Categoría,Monto,Moneda,Frecuencia,Próximo cobro,Estado,Notas';
        const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = subs.map(s => [
          s.name, s.category, s.amount, s.currency, s.billing_cycle, s.next_payment, s.status, s.notes || ''
        ].map(csvEsc).join(','));
        const csv = '\uFEFF' + [header, ...lines].join('\r\n');
        setSecurityHeaders(res);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="recurrente-suscripciones-${todayISO()}.csv"`
        });
        return res.end(csv);
      }
      return sendJSON(res, 200, {
        exported_at: new Date().toISOString(),
        settings,
        subscriptions: subs,
        payments: pays
      });
    }

    if (method === 'POST' && pathname === '/api/seed') {
      seedSampleData(true);
      notifyDbChange('SEED', 'subscriptions', 'Datos de ejemplo restaurados en SQLite');
      return sendJSON(res, 200, {
        subscriptions: listSubscriptions(),
        payments: listPayments(),
        settings: getSettings()
      });
    }

    if (method === 'POST' && pathname === '/api/reset') {
      db.exec('DELETE FROM payments; DELETE FROM subscriptions;');
      notifyDbChange('RESET', 'subscriptions', 'Todas las suscripciones y pagos eliminados');
      return sendJSON(res, 200, {
        subscriptions: [],
        payments: [],
        settings: getSettings()
      });
    }

    return sendJSON(res, 404, { error: 'Endpoint no encontrado.' });
  } catch (err) {
    console.error('[API Error]', err);
    return sendJSON(res, 400, { error: err.message || 'Error interno del servidor.' });
  }
}

/* ==================== Servidor HTTP ==================== */
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    return handleAPI(req, res, url);
  }
  return serveStatic(req, res, url.pathname);
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Recurrente PWA servidor activo en http://localhost:${PORT}`);
    console.log(`Base de datos SQLite: ${DB_PATH}`);
  });
}

module.exports = { server, db };

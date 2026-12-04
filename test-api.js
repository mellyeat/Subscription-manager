'use strict';

const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

// Usar una BD temporal aislada para no tocar los datos reales del usuario
const tmpDb = path.join(os.tmpdir(), `recurrente-test-${Date.now()}.db`);
process.env.DB_PATH = tmpDb;

const { server } = require('./server.js');

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  let passed = 0;

  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  }

  try {
    await test('GET /api/health devuelve estado ok y motor sqlite', async () => {
      const res = await fetch(`${base}/api/health`);
      assert.equal(res.status, 200);
      const j = await res.json();
      assert.equal(j.status, 'ok');
      assert.equal(j.database, 'sqlite');
      assert.ok(j.subscriptions >= 6);
    });

    let createdId;
    await test('POST /api/subscriptions crea y valida una suscripción', async () => {
      const bad = await fetch(`${base}/api/subscriptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '', amount: -5, next_payment: 'invalid' })
      });
      assert.equal(bad.status, 400);

      const res = await fetch(`${base}/api/subscriptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Figma Pro',
          category: 'Software',
          amount: 15,
          currency: 'USD',
          billing_cycle: 'monthly',
          next_payment: '2026-12-15',
          status: 'active',
          notes: 'Prueba automatizada'
        })
      });
      assert.equal(res.status, 201);
      const j = await res.json();
      assert.equal(j.data.name, 'Figma Pro');
      createdId = j.data.id;
    });

    await test('PUT /api/subscriptions/:id actualiza suscripción existente', async () => {
      const res = await fetch(`${base}/api/subscriptions/${createdId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Figma Pro Team',
          category: 'Software',
          amount: 18,
          currency: 'USD',
          billing_cycle: 'monthly',
          next_payment: '2026-12-15',
          status: 'active'
        })
      });
      assert.equal(res.status, 200);
      const j = await res.json();
      assert.equal(j.data.amount, 18);
    });

    await test('POST /api/subscriptions/:id/pay registra pago y avanza fecha un mes', async () => {
      const res = await fetch(`${base}/api/subscriptions/${createdId}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paid_at: '2026-12-01' })
      });
      assert.equal(res.status, 201);
      const j = await res.json();
      assert.equal(j.data.subscription.next_payment, '2027-01-15');
      assert.equal(j.data.payment.amount, 18);
    });

    await test('POST /api/sync procesa cola offline por lotes', async () => {
      const res = await fetch(`${base}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [
            {
              queueId: 1,
              type: 'UPSERT_SUB',
              payload: {
                id: 'offline-sub-1',
                name: 'Notion Plus',
                category: 'Software',
                amount: 10,
                currency: 'USD',
                billing_cycle: 'monthly',
                next_payment: '2026-12-20',
                status: 'active'
              }
            },
            { queueId: 2, type: 'UPDATE_SETTINGS', payload: { base_currency: 'MXN', monthly_budget: 3000, alert_days: 7 } }
          ]
        })
      });
      assert.equal(res.status, 200);
      const j = await res.json();
      assert.equal(j.processed, 2);
      assert.ok(j.results.every((r) => r.ok));
      assert.ok(j.snapshot.subscriptions.some((s) => s.id === 'offline-sub-1'));
      assert.equal(j.snapshot.settings.monthly_budget, 3000);
    });

    await test('GET /api/rates?base=MXN entrega tasas válidas para MXN/USD/EUR', async () => {
      const res = await fetch(`${base}/api/rates?base=MXN`);
      assert.equal(res.status, 200);
      const j = await res.json();
      assert.equal(j.base, 'MXN');
      assert.ok(j.rates.USD > 0 && j.rates.EUR > 0 && j.rates.MXN === 1);
    });

    await test('GET /api/export?format=csv genera CSV descargable', async () => {
      const res = await fetch(`${base}/api/export?format=csv`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes('Figma Pro Team'));
    });

    await test('DELETE /api/subscriptions/:id elimina suscripción y cascada de pagos', async () => {
      const res = await fetch(`${base}/api/subscriptions/${createdId}`, { method: 'DELETE' });
      assert.equal(res.status, 200);
      const j = await res.json();
      assert.equal(j.deleted, true);
    });

    await test('Seguridad: archivos internos (server.js, schema.sql, .db) bloqueados con 404', async () => {
      for (const p of ['/server.js', '/schema.sql', '/package.json', '/data/recurrente.db']) {
        const res = await fetch(`${base}${p}`);
        assert.equal(res.status, 404, `Esperaba 404 para ${p}`);
      }
      const sw = await fetch(`${base}/sw.js`);
      assert.equal(sw.status, 200);
      assert.equal(sw.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(sw.headers.get('cache-control').includes('no-cache'));

      const manifest = await fetch(`${base}/manifest.json`);
      assert.equal(manifest.status, 200);
      assert.ok(manifest.headers.get('content-type').includes('application/manifest+json'));
    });

    await test('Monitor SQLite: /db, /api/db/snapshot y stream SSE /api/db/stream en vivo', async () => {
      const page = await fetch(`${base}/db`);
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.ok(html.includes('Monitor SQLite en vivo'));

      const snapRes = await fetch(`${base}/api/db/snapshot`);
      assert.equal(snapRes.status, 200);
      const snap = await snapRes.json();
      assert.ok(Array.isArray(snap.tables.subscriptions));
      assert.ok(Array.isArray(snap.recent_events) && snap.recent_events.length > 0);

      // Comprobar que SSE entrega un evento en vivo al insertar un registro
      const ac = new AbortController();
      const streamRes = await fetch(`${base}/api/db/stream`, { signal: ac.signal });
      assert.equal(streamRes.status, 200);
      assert.ok(streamRes.headers.get('content-type').includes('text/event-stream'));
      const reader = streamRes.body.getReader();
      const dec = new TextDecoder();

      const firstChunk = await reader.read();
      assert.ok(dec.decode(firstChunk.value).includes('event: connected'));

      await fetch(`${base}/api/subscriptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'SSE Live Test',
          category: 'Software',
          amount: 99,
          currency: 'MXN',
          billing_cycle: 'monthly',
          next_payment: '2026-12-25',
          status: 'active'
        })
      });

      const liveChunk = await reader.read();
      const liveText = dec.decode(liveChunk.value);
      assert.ok(liveText.includes('event: db-change'));
      assert.ok(liveText.includes('SSE Live Test'));
      ac.abort();
    });

    console.log(`\nTodas las pruebas pasaron (${passed}/10).`);
  } finally {
    server.close();
    for (const f of [tmpDb, `${tmpDb}-wal`, `${tmpDb}-shm`]) {
      try { fs.unlinkSync(f); } catch {}
    }
  }
}

run().catch((err) => {
  console.error('Fallo en pruebas:', err);
  process.exit(1);
});

/* ==========================================================================
   Recurrente · Almacenamiento local persistente con IndexedDB
   Stores: subscriptions, payments, settings, rates, sync_queue
   ========================================================================== */
(() => {
  const DB_NAME = 'RecurrenteDB';
  const DB_VERSION = 1;
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('subscriptions')) {
          const s = db.createObjectStore('subscriptions', { keyPath: 'id' });
          s.createIndex('next_payment', 'next_payment', { unique: false });
          s.createIndex('status', 'status', { unique: false });
          s.createIndex('category', 'category', { unique: false });
        }
        if (!db.objectStoreNames.contains('payments')) {
          const p = db.createObjectStore('payments', { keyPath: 'id' });
          p.createIndex('paid_at', 'paid_at', { unique: false });
          p.createIndex('subscription_id', 'subscription_id', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('rates')) {
          db.createObjectStore('rates', { keyPath: 'base' });
        }
        if (!db.objectStoreNames.contains('sync_queue')) {
          db.createObjectStore('sync_queue', { keyPath: 'queueId', autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function tx(storeNames, mode, work) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeNames, mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Transacción abortada'));
      Promise.resolve(work(transaction)).then((r) => { result = r; }).catch(reject);
    });
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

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

  function buildLocalSeed() {
    const base = todayISO();
    const subscriptions = [
      { id: 'sub-spotify-duo', name: 'Spotify Duo', category: 'Música', amount: 169.00, currency: 'MXN', billing_cycle: 'monthly', next_payment: shiftDays(base, 2), status: 'active', notes: 'Plan compartido familiar · cargo automático' },
      { id: 'sub-netflix-estandar', name: 'Netflix Estándar', category: 'Streaming', amount: 219.00, currency: 'MXN', billing_cycle: 'monthly', next_payment: shiftDays(base, 5), status: 'active', notes: 'Full HD sin anuncios' },
      { id: 'sub-icloud-200', name: 'iCloud+ 200 GB', category: 'Nube', amount: 49.00, currency: 'MXN', billing_cycle: 'monthly', next_payment: shiftDays(base, 9), status: 'active', notes: 'Respaldo de fotos y dispositivos' },
      { id: 'sub-github-copilot', name: 'GitHub Copilot Pro', category: 'Software', amount: 10.00, currency: 'USD', billing_cycle: 'monthly', next_payment: shiftDays(base, 12), status: 'active', notes: 'Facturado en dólares con tarjeta digital' },
      { id: 'sub-smartfit', name: 'Smart Fit Plan Black', category: 'Salud', amount: 599.00, currency: 'MXN', billing_cycle: 'monthly', next_payment: shiftDays(base, 16), status: 'active', notes: 'Domiciliado los días de corte mensual' },
      { id: 'sub-chatgpt-plus', name: 'ChatGPT Plus', category: 'Software', amount: 20.00, currency: 'USD', billing_cycle: 'monthly', next_payment: shiftDays(base, 21), status: 'active', notes: 'Herramienta de estudio y desarrollo' },
      { id: 'sub-prime-anual', name: 'Amazon Prime', category: 'Servicios', amount: 899.00, currency: 'MXN', billing_cycle: 'yearly', next_payment: shiftDays(base, 64), status: 'active', notes: 'Renovación anual con Prime Video incluido' },
      { id: 'sub-gamepass', name: 'Xbox Game Pass', category: 'Juegos', amount: 249.00, currency: 'MXN', billing_cycle: 'monthly', next_payment: shiftDays(base, 18), status: 'paused', notes: 'Pausada durante periodo de exámenes' }
    ];
    const payments = [];
    const monthly = subscriptions.filter((s) => s.status === 'active' && s.billing_cycle === 'monthly');
    for (let m = 1; m <= 4; m++) {
      for (const s of monthly) {
        if (s.id === 'sub-chatgpt-plus' && m > 2) continue;
        if (s.id === 'sub-github-copilot' && m > 3) continue;
        payments.push({
          id: `pay-${s.id}-m${m}`,
          subscription_id: s.id,
          name: s.name,
          category: s.category,
          amount: s.amount,
          currency: s.currency,
          paid_at: shiftDays(s.next_payment, -30 * m)
        });
      }
    }
    payments.push({
      id: 'pay-icloud-cur',
      subscription_id: 'sub-icloud-200',
      name: 'iCloud+ 200 GB',
      category: 'Nube',
      amount: 49.00,
      currency: 'MXN',
      paid_at: base
    });
    return { subscriptions, payments };
  }

  const DEFAULT_SETTINGS = {
    base_currency: 'MXN',
    monthly_budget: 2500,
    alert_days: 5,
    notifications_enabled: false
  };

  window.RecurrenteStorage = {
    DEFAULT_SETTINGS,

    async getAllSubscriptions() {
      return tx(['subscriptions'], 'readonly', async (t) => {
        const list = await reqToPromise(t.objectStore('subscriptions').getAll());
        return list.sort((a, b) => {
          if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
          return String(a.next_payment).localeCompare(String(b.next_payment));
        });
      });
    },

    async putSubscription(sub) {
      return tx(['subscriptions'], 'readwrite', (t) => reqToPromise(t.objectStore('subscriptions').put(sub)));
    },

    async deleteSubscription(id) {
      return tx(['subscriptions', 'payments'], 'readwrite', async (t) => {
        t.objectStore('subscriptions').delete(id);
        const pays = await reqToPromise(t.objectStore('payments').getAll());
        for (const p of pays) {
          if (p.subscription_id === id) t.objectStore('payments').delete(p.id);
        }
      });
    },

    async getAllPayments() {
      return tx(['payments'], 'readonly', async (t) => {
        const list = await reqToPromise(t.objectStore('payments').getAll());
        return list.sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)));
      });
    },

    async putPayment(pay) {
      return tx(['payments'], 'readwrite', (t) => reqToPromise(t.objectStore('payments').put(pay)));
    },

    async deletePayment(id) {
      return tx(['payments'], 'readwrite', (t) => reqToPromise(t.objectStore('payments').delete(id)));
    },

    async getSettings() {
      return tx(['settings'], 'readonly', async (t) => {
        const row = await reqToPromise(t.objectStore('settings').get('app'));
        return row ? { ...DEFAULT_SETTINGS, ...row.value } : { ...DEFAULT_SETTINGS };
      });
    },

    async saveSettings(value) {
      const merged = { ...DEFAULT_SETTINGS, ...value };
      await tx(['settings'], 'readwrite', (t) => reqToPromise(t.objectStore('settings').put({ key: 'app', value: merged })));
      return merged;
    },

    async getMeta(key) {
      return tx(['settings'], 'readonly', async (t) => {
        const row = await reqToPromise(t.objectStore('settings').get(`meta:${key}`));
        return row ? row.value : null;
      });
    },

    async setMeta(key, value) {
      return tx(['settings'], 'readwrite', (t) => reqToPromise(t.objectStore('settings').put({ key: `meta:${key}`, value })));
    },

    async getRates(base) {
      return tx(['rates'], 'readonly', (t) => reqToPromise(t.objectStore('rates').get(base)));
    },

    async saveRates(record) {
      return tx(['rates'], 'readwrite', (t) => reqToPromise(t.objectStore('rates').put(record)));
    },

    async enqueue(op) {
      return tx(['sync_queue'], 'readwrite', (t) =>
        reqToPromise(t.objectStore('sync_queue').add({ ...op, created_at: new Date().toISOString() }))
      );
    },

    async getQueue() {
      return tx(['sync_queue'], 'readonly', (t) => reqToPromise(t.objectStore('sync_queue').getAll()));
    },

    async removeQueueIds(ids) {
      return tx(['sync_queue'], 'readwrite', (t) => {
        const store = t.objectStore('sync_queue');
        for (const id of ids) store.delete(id);
      });
    },

    async replaceSnapshot({ subscriptions, payments, settings }) {
      return tx(['subscriptions', 'payments', 'settings'], 'readwrite', (t) => {
        if (Array.isArray(subscriptions)) {
          const s = t.objectStore('subscriptions');
          s.clear();
          for (const item of subscriptions) s.put(item);
        }
        if (Array.isArray(payments)) {
          const p = t.objectStore('payments');
          p.clear();
          for (const item of payments) p.put(item);
        }
        if (settings) {
          t.objectStore('settings').put({ key: 'app', value: { ...DEFAULT_SETTINGS, ...settings } });
        }
      });
    },

    async ensureSeedIfEmpty() {
      const initialized = await this.getMeta('initialized');
      const subs = await this.getAllSubscriptions();
      if (!initialized && subs.length === 0) {
        const seed = buildLocalSeed();
        await this.replaceSnapshot({ ...seed, settings: DEFAULT_SETTINGS });
        await this.setMeta('initialized', true);
        return true;
      }
      return false;
    },

    async seedLocalSample() {
      const seed = buildLocalSeed();
      await this.replaceSnapshot({ ...seed, settings: await this.getSettings() });
      await this.setMeta('initialized', true);
      return seed;
    },

    async clearAllData() {
      await this.replaceSnapshot({ subscriptions: [], payments: [] });
      await this.setMeta('initialized', true);
    }
  };
})();

/* ==========================================================================
   Recurrente · Capa de API, sincronización offline y tipos de cambio en vivo
   Soporta:
     1) Backend Node.js + SQLite (/api/*)
     2) Supabase (PostgreSQL + RLS) si se configura en config.js
     3) Modo offline-first 100% funcional con IndexedDB + cola de sincronización
   ========================================================================== */
(() => {
  const Store = window.RecurrenteStorage;
  const cfg = window.APP_CONFIG || {};
  const API_BASE = (cfg.API_BASE || '').replace(/\/$/, '');
  const useSupabase = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const sb = useSupabase ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

  const FALLBACK_RATES = {
    MXN: { MXN: 1, USD: 0.05, EUR: 0.046 },
    USD: { MXN: 20.0, USD: 1, EUR: 0.92 },
    EUR: { MXN: 21.7, USD: 1.09, EUR: 1 }
  };

  const listeners = new Set();
  const state = {
    mode: useSupabase ? 'supabase' : 'checking', // 'api' | 'supabase' | 'local'
    online: navigator.onLine,
    syncing: false,
    pendingCount: 0,
    lastSync: null,
    serverVersion: null
  };

  function emit() {
    const snap = { ...state };
    listeners.forEach((fn) => fn(snap));
  }

  function todayISO() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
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

  async function apiFetch(endpoint, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeout || 5000);
    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {})
        }
      });
      clearTimeout(timeout);
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const j = await res.json(); if (j.error) msg = j.error; } catch {}
        throw new Error(msg);
      }
      return await res.json();
    } catch (err) {
      clearTimeout(timeout);
      throw err;
    }
  }

  async function detectBackend() {
    if (useSupabase) {
      state.mode = 'supabase';
      emit();
      return 'supabase';
    }
    if (!navigator.onLine) {
      state.mode = 'local';
      emit();
      return 'local';
    }
    try {
      const health = await apiFetch('/api/health', { timeout: 2500 });
      if (health && health.status === 'ok') {
        state.mode = 'api';
        state.serverVersion = health.version;
        emit();
        return 'api';
      }
    } catch {
      // Sin servidor REST (ej. archivo estático o sin red)
    }
    state.mode = 'local';
    emit();
    return 'local';
  }

  async function refreshPendingCount() {
    const q = await Store.getQueue();
    state.pendingCount = q.length;
    emit();
    return q.length;
  }

  async function registerBgSync() {
    try {
      if ('serviceWorker' in navigator && 'SyncManager' in window) {
        const reg = await navigator.serviceWorker.ready;
        await reg.sync.register('recurrente-sync');
      }
    } catch {
      // Background Sync no disponible en este navegador
    }
  }

  async function loadAll() {
    state.online = navigator.onLine;
    state.lastSync = await Store.getMeta('lastSync');
    await refreshPendingCount();
    await detectBackend();

    // Si hay operaciones pendientes y volvimos a tener red, sincronizar primero
    if (state.online && state.mode !== 'local' && state.pendingCount > 0) {
      await syncPending();
    }

    if (state.online && state.mode === 'api') {
      try {
        const [subsRes, paysRes, setRes] = await Promise.all([
          apiFetch('/api/subscriptions'),
          apiFetch('/api/payments'),
          apiFetch('/api/settings')
        ]);
        const snapshot = {
          subscriptions: subsRes.data || [],
          payments: paysRes.data || [],
          settings: setRes.data || Store.DEFAULT_SETTINGS
        };
        await Store.replaceSnapshot(snapshot);
        await Store.setMeta('initialized', true);
        state.lastSync = new Date().toISOString();
        await Store.setMeta('lastSync', state.lastSync);
        emit();
        return snapshot;
      } catch {
        // Fallback silencioso a IndexedDB si la red cayó durante la carga
      }
    } else if (state.online && state.mode === 'supabase') {
      try {
        const [sRes, pRes] = await Promise.all([
          sb.from('subscriptions').select('*').order('next_payment'),
          sb.from('payments').select('*, subscriptions(name, category)').order('paid_at', { ascending: false }).limit(200)
        ]);
        if (!sRes.error && !pRes.error) {
          const pays = (pRes.data || []).map((p) => ({
            ...p,
            name: p.subscriptions?.name || p.name || 'Suscripción',
            category: p.subscriptions?.category || p.category || 'Otros'
          }));
          const settings = await Store.getSettings();
          await Store.replaceSnapshot({ subscriptions: sRes.data || [], payments: pays, settings });
          state.lastSync = new Date().toISOString();
          await Store.setMeta('lastSync', state.lastSync);
          emit();
          return { subscriptions: sRes.data || [], payments: pays, settings };
        }
      } catch {}
    }

    // Modo offline o estático: garantizar datos locales en IndexedDB
    await Store.ensureSeedIfEmpty();
    const [subscriptions, payments, settings] = await Promise.all([
      Store.getAllSubscriptions(),
      Store.getAllPayments(),
      Store.getSettings()
    ]);
    emit();
    return { subscriptions, payments, settings };
  }

  async function saveSubscription(input) {
    const isEdit = !!input.id;
    const sub = {
      id: input.id || (crypto.randomUUID ? crypto.randomUUID() : `sub-${Date.now()}-${Math.random().toString(16).slice(2)}`),
      name: String(input.name || '').trim(),
      category: input.category || 'Otros',
      amount: Math.round(Number(input.amount) * 100) / 100,
      currency: input.currency || 'MXN',
      billing_cycle: input.billing_cycle || 'monthly',
      next_payment: input.next_payment,
      status: input.status || 'active',
      notes: input.notes ? String(input.notes).trim() : null,
      updated_at: new Date().toISOString()
    };

    // 1. Escritura inmediata en IndexedDB (offline-first)
    await Store.putSubscription(sub);

    // 2. Sincronizar con backend o encolar si está offline
    if (navigator.onLine && state.mode === 'api') {
      try {
        const res = await apiFetch(isEdit ? `/api/subscriptions/${encodeURIComponent(sub.id)}` : '/api/subscriptions', {
          method: isEdit ? 'PUT' : 'POST',
          body: JSON.stringify(sub)
        });
        if (res.data) await Store.putSubscription(res.data);
        state.lastSync = new Date().toISOString();
        await Store.setMeta('lastSync', state.lastSync);
        emit();
        return { data: res.data || sub, queued: false };
      } catch {}
    } else if (navigator.onLine && state.mode === 'supabase') {
      try {
        const { error } = await sb.from('subscriptions').upsert(sub);
        if (!error) return { data: sub, queued: false };
      } catch {}
    }

    if (state.mode !== 'local' || !navigator.onLine) {
      await Store.enqueue({ type: 'UPSERT_SUB', payload: sub });
      await refreshPendingCount();
      await registerBgSync();
      return { data: sub, queued: true };
    }
    return { data: sub, queued: false };
  }

  async function deleteSubscription(id) {
    await Store.deleteSubscription(id);

    if (navigator.onLine && state.mode === 'api') {
      try {
        await apiFetch(`/api/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.lastSync = new Date().toISOString();
        await Store.setMeta('lastSync', state.lastSync);
        emit();
        return { queued: false };
      } catch {}
    } else if (navigator.onLine && state.mode === 'supabase') {
      try {
        const { error } = await sb.from('subscriptions').delete().eq('id', id);
        if (!error) return { queued: false };
      } catch {}
    }

    if (state.mode !== 'local' || !navigator.onLine) {
      await Store.enqueue({ type: 'DELETE_SUB', payload: { id } });
      await refreshPendingCount();
      await registerBgSync();
      return { queued: true };
    }
    return { queued: false };
  }

  async function paySubscription(sub) {
    const paidAt = todayISO();
    const paymentId = crypto.randomUUID ? crypto.randomUUID() : `pay-${Date.now()}`;
    const nextPayment = addCycle(sub.next_payment, sub.billing_cycle);

    const payment = {
      id: paymentId,
      subscription_id: sub.id,
      name: sub.name,
      category: sub.category,
      amount: sub.amount,
      currency: sub.currency,
      paid_at: paidAt
    };
    const updatedSub = { ...sub, next_payment: nextPayment, updated_at: new Date().toISOString() };

    await Store.putPayment(payment);
    await Store.putSubscription(updatedSub);

    if (navigator.onLine && state.mode === 'api') {
      try {
        await apiFetch(`/api/subscriptions/${encodeURIComponent(sub.id)}/pay`, {
          method: 'POST',
          body: JSON.stringify({ paid_at: paidAt, payment_id: paymentId })
        });
        state.lastSync = new Date().toISOString();
        await Store.setMeta('lastSync', state.lastSync);
        emit();
        return { payment, subscription: updatedSub, queued: false };
      } catch {}
    } else if (navigator.onLine && state.mode === 'supabase') {
      try {
        const r1 = await sb.from('payments').insert({ id: paymentId, subscription_id: sub.id, amount: sub.amount, currency: sub.currency, paid_at: paidAt });
        const r2 = await sb.from('subscriptions').update({ next_payment: nextPayment }).eq('id', sub.id);
        if (!r1.error && !r2.error) return { payment, subscription: updatedSub, queued: false };
      } catch {}
    }

    if (state.mode !== 'local' || !navigator.onLine) {
      await Store.enqueue({
        type: 'PAY_SUB',
        payload: { subscription_id: sub.id, paid_at: paidAt, payment_id: paymentId }
      });
      await refreshPendingCount();
      await registerBgSync();
      return { payment, subscription: updatedSub, queued: true };
    }
    return { payment, subscription: updatedSub, queued: false };
  }

  async function deletePayment(id) {
    await Store.deletePayment(id);
    if (navigator.onLine && state.mode === 'api') {
      try {
        await apiFetch(`/api/payments/${encodeURIComponent(id)}`, { method: 'DELETE' });
        return { queued: false };
      } catch {}
    } else if (navigator.onLine && state.mode === 'supabase') {
      try {
        const { error } = await sb.from('payments').delete().eq('id', id);
        if (!error) return { queued: false };
      } catch {}
    }
    if (state.mode !== 'local' || !navigator.onLine) {
      await Store.enqueue({ type: 'DELETE_PAY', payload: { id } });
      await refreshPendingCount();
      return { queued: true };
    }
    return { queued: false };
  }

  async function saveSettings(patch) {
    const saved = await Store.saveSettings(patch);
    if (navigator.onLine && state.mode === 'api') {
      try {
        await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify(saved) });
        state.lastSync = new Date().toISOString();
        await Store.setMeta('lastSync', state.lastSync);
        emit();
        return { data: saved, queued: false };
      } catch {}
    }
    if (state.mode !== 'local' || !navigator.onLine) {
      await Store.enqueue({ type: 'UPDATE_SETTINGS', payload: saved });
      await refreshPendingCount();
      return { data: saved, queued: true };
    }
    return { data: saved, queued: false };
  }

  async function syncPending() {
    if (state.syncing) return { synced: 0 };
    if (!navigator.onLine) {
      state.online = false;
      emit();
      return { synced: 0, offline: true };
    }

    await detectBackend();
    const queue = await Store.getQueue();
    if (queue.length === 0) {
      state.pendingCount = 0;
      emit();
      return { synced: 0 };
    }
    if (state.mode === 'local') {
      return { synced: 0, localOnly: true };
    }

    state.syncing = true;
    emit();

    try {
      if (state.mode === 'api') {
        const res = await apiFetch('/api/sync', {
          method: 'POST',
          body: JSON.stringify({ operations: queue }),
          timeout: 8000
        });
        const okIds = (res.results || []).filter((r) => r.ok).map((r) => r.queueId);
        if (okIds.length) await Store.removeQueueIds(okIds);
        if (res.snapshot) await Store.replaceSnapshot(res.snapshot);
        state.lastSync = res.synced_at || new Date().toISOString();
        await Store.setMeta('lastSync', state.lastSync);
        state.syncing = false;
        await refreshPendingCount();
        return { synced: okIds.length, snapshot: res.snapshot };
      }

      if (state.mode === 'supabase') {
        const okIds = [];
        for (const op of queue) {
          let err = null;
          if (op.type === 'UPSERT_SUB') ({ error: err } = await sb.from('subscriptions').upsert(op.payload));
          else if (op.type === 'DELETE_SUB') ({ error: err } = await sb.from('subscriptions').delete().eq('id', op.payload.id));
          else if (op.type === 'PAY_SUB') {
            const r1 = await sb.from('payments').insert({ id: op.payload.payment_id, subscription_id: op.payload.subscription_id, paid_at: op.payload.paid_at, amount: 0, currency: 'MXN' });
            err = r1.error;
          }
          if (!err) okIds.push(op.queueId);
        }
        if (okIds.length) await Store.removeQueueIds(okIds);
        state.lastSync = new Date().toISOString();
        await Store.setMeta('lastSync', state.lastSync);
        state.syncing = false;
        await refreshPendingCount();
        return { synced: okIds.length };
      }
    } catch (err) {
      state.syncing = false;
      emit();
      return { synced: 0, error: err.message };
    }
    state.syncing = false;
    emit();
    return { synced: 0 };
  }

  /* ==================== API Externa de Tipos de Cambio ==================== */
  async function fetchExchangeRates(base = 'MXN', forceRefresh = false) {
    const cached = await Store.getRates(base);
    const ONE_HOUR = 3600 * 1000;
    if (!forceRefresh && cached && (Date.now() - Date.parse(cached.fetched_at)) < ONE_HOUR) {
      return cached;
    }

    if (navigator.onLine) {
      // 1. Preferir endpoint del backend (cachea en SQLite y evita límites de rate)
      if (state.mode === 'api') {
        try {
          const data = await apiFetch(`/api/rates?base=${encodeURIComponent(base)}`, { timeout: 5000 });
          if (data && data.rates) {
            await Store.saveRates(data);
            return data;
          }
        } catch {}
      }
      // 2. Fallback directo desde el cliente a APIs públicas CORS-enabled
      const directProviders = [
        {
          name: 'open.er-api.com',
          url: `https://open.er-api.com/v6/latest/${base}`,
          parse: (j) => j?.rates ? { MXN: +j.rates.MXN, USD: +j.rates.USD, EUR: +j.rates.EUR } : null
        },
        {
          name: 'api.frankfurter.app',
          url: `https://api.frankfurter.app/latest?from=${base}&to=MXN,USD,EUR`,
          parse: (j) => j?.rates ? {
            MXN: base === 'MXN' ? 1 : +j.rates.MXN,
            USD: base === 'USD' ? 1 : +j.rates.USD,
            EUR: base === 'EUR' ? 1 : +j.rates.EUR
          } : null
        }
      ];
      for (const p of directProviders) {
        try {
          const r = await fetch(p.url);
          if (!r.ok) continue;
          const j = await r.json();
          const rates = p.parse(j);
          if (rates && Number.isFinite(rates.MXN) && Number.isFinite(rates.USD) && Number.isFinite(rates.EUR)) {
            const record = { base, rates, source: p.name, fetched_at: new Date().toISOString(), cached: false };
            await Store.saveRates(record);
            return record;
          }
        } catch {}
      }
    }

    if (cached) return { ...cached, stale: true };
    return {
      base,
      rates: FALLBACK_RATES[base] || FALLBACK_RATES.MXN,
      source: 'referencia offline',
      fetched_at: new Date().toISOString(),
      stale: true
    };
  }

  async function seedSample() {
    if (navigator.onLine && state.mode === 'api') {
      const res = await apiFetch('/api/seed', { method: 'POST' });
      await Store.replaceSnapshot(res);
      return res;
    }
    const local = await Store.seedLocalSample();
    return { ...local, settings: await Store.getSettings() };
  }

  async function resetAll() {
    if (navigator.onLine && state.mode === 'api') {
      const res = await apiFetch('/api/reset', { method: 'POST' });
      await Store.replaceSnapshot(res);
      return res;
    }
    await Store.clearAllData();
    return { subscriptions: [], payments: [], settings: await Store.getSettings() };
  }

  window.addEventListener('online', () => {
    state.online = true;
    emit();
  });
  window.addEventListener('offline', () => {
    state.online = false;
    emit();
  });

  window.RecurrenteAPI = {
    todayISO,
    addCycle,
    getState: () => ({ ...state }),
    subscribe: (fn) => { listeners.add(fn); fn({ ...state }); return () => listeners.delete(fn); },
    supabase: sb,
    useSupabase,
    loadAll,
    saveSubscription,
    deleteSubscription,
    paySubscription,
    deletePayment,
    saveSettings,
    syncPending,
    fetchExchangeRates,
    seedSample,
    resetAll
  };
})();

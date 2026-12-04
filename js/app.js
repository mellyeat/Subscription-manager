/* ==========================================================================
   Recurrente · Aplicación principal PWA
   Vistas: overview (Resumen), list (Suscripciones), analytics (Análisis y pagos),
           settings (Ajustes y PWA)
   ========================================================================== */
(() => {
  const API = window.RecurrenteAPI;
  const Store = window.RecurrenteStorage;
  const Catalog = window.RecurrenteCatalog;
  const $ = (sel, root = document) => root.querySelector(sel);

  /* ==================== Estado de la aplicación ==================== */
  const app = {
    view: 'overview',          // 'overview' | 'list' | 'analytics' | 'settings'
    overviewTab: 'monthly',    // 'monthly' | 'upcoming' | 'annual' | 'paid'
    subs: [],
    pays: [],
    settings: { ...Store.DEFAULT_SETTINGS },
    rates: {
      base: 'MXN',
      rates: { MXN: 1, USD: 0.05, EUR: 0.046 },
      source: 'cargando…',
      fetched_at: null,
      stale: false
    },
    conn: API.getState(),
    filters: {
      q: '',
      status: 'all',           // 'all' | 'active' | 'paused'
      category: 'all',
      sort: 'next_payment'     // 'next_payment' | 'amount_desc' | 'name'
    },
    editingId: null,
    deferredInstallPrompt: null,
    swWaiting: null,
    swStatus: 'No registrado'
  };

  /* ==================== Utilerías de negocio y formato ==================== */
  const CYCLES = {
    weekly: 'Semanal',
    monthly: 'Mensual',
    quarterly: 'Trimestral',
    yearly: 'Anual'
  };

  const CYCLE_SHORT = {
    weekly: 'sem',
    monthly: 'mes',
    quarterly: 'trim',
    yearly: 'año'
  };

  const CYCLE_MONTH_FACTOR = {
    weekly: 52 / 12,
    monthly: 1,
    quarterly: 1 / 3,
    yearly: 1 / 12
  };

  // Tintes suaves de identidad por categoría (separados ≥60°, nunca saturados)
  const IDENTITY_PALETTE = [
    { bg: '#e6effb', ink: '#15438a' },
    { bg: '#e4f3ec', ink: '#17593a' },
    { bg: '#f6ece2', ink: '#7a4517' },
    { bg: '#eceaf6', ink: '#42357a' },
    { bg: '#f5e8eb', ink: '#7d2838' },
    { bg: '#e5f2f4', ink: '#165661' }
  ];

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }

  function avatarStyle(name) {
    let h = 0;
    const s = String(name || 'R');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997;
    const p = IDENTITY_PALETTE[h % IDENTITY_PALETTE.length];
    return `background:${p.bg};color:${p.ink}`;
  }

  function initials(name) {
    const parts = String(name || '?').trim().split(/\s+/);
    return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  }

  function renderServiceLogo(name) {
    const svg = Catalog && Catalog.getLogoSVG(name);
    if (svg) {
      return `<span class="brand-logo-slot" aria-hidden="true">${svg}</span>`;
    }
    return `<span class="sub-avatar" style="${avatarStyle(name)}" aria-hidden="true">${esc(initials(name))}</span>`;
  }

  function parseISO(s) {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function todayDate() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function daysUntil(isoDate) {
    return Math.round((parseISO(isoDate) - todayDate()) / 86400000);
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  // Convierte cualquier monto (MXN, USD, EUR) a la moneda base usando las tasas activas
  function toBase(amount, fromCurrency) {
    const base = app.settings.base_currency || 'MXN';
    const val = Number(amount) || 0;
    if (!fromCurrency || fromCurrency === base) return round2(val);
    const rateFromBase = app.rates?.rates?.[fromCurrency];
    if (!rateFromBase || rateFromBase <= 0) return round2(val);
    // app.rates.rates[C] = cuántas unidades de C equivalen a 1 unidad de base
    return round2(val / rateFromBase);
  }

  function monthlyEquivalentBase(sub) {
    const factor = CYCLE_MONTH_FACTOR[sub.billing_cycle] || 1;
    return round2(toBase(sub.amount, sub.currency) * factor);
  }

  function fmtMoney(amount, currency = app.settings.base_currency || 'MXN', decimals = 2) {
    const formatted = new Intl.NumberFormat('es-MX', {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    }).format(Number(amount) || 0);
    // Eliminar espacio entre símbolo y cifra si el motor regional lo añade
    return formatted.replace(/([^\d-])\s+(\d)/, '$1$2');
  }

  function fmtShortTime(isoStr) {
    if (!isoStr) return 'Sin sincronizar';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return 'Reciente';
    return new Intl.DateTimeFormat('es-MX', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
    }).format(d);
  }

  function dueBadge(sub) {
    if (sub.status === 'paused') return '<span class="pill">Pausada</span>';
    const d = daysUntil(sub.next_payment);
    if (d < 0) return `<span class="pill neg">Vencido hace ${-d} d</span>`;
    if (d === 0) return '<span class="pill warn">Cobra hoy</span>';
    if (d <= app.settings.alert_days) return `<span class="pill warn">En ${d} d</span>`;
    return `<span class="pill pos">En ${d} d</span>`;
  }

  /* ==================== Cálculos reconciliados (single source of truth) ==================== */
  function computeMetrics() {
    const base = app.settings.base_currency || 'MXN';
    const active = app.subs.filter((s) => s.status === 'active');
    const paused = app.subs.filter((s) => s.status === 'paused');

    // Sumar equivalentes mensuales ya redondeados a 2 decimales (regla de reconciliación)
    const monthlyItems = active.map((s) => ({ sub: s, monthlyBase: monthlyEquivalentBase(s) }));
    const monthlyTotal = round2(monthlyItems.reduce((acc, x) => acc + x.monthlyBase, 0));
    const annualTotal = round2(monthlyTotal * 12);

    // Cobros en los próximos 7 días (incluyendo vencidos pendientes)
    const upcoming7 = active.filter((s) => daysUntil(s.next_payment) <= 7);
    const upcoming7Total = round2(upcoming7.reduce((acc, s) => acc + toBase(s.amount, s.currency), 0));

    // Cobros en los próximos 30 días
    const upcoming30 = active.filter((s) => daysUntil(s.next_payment) <= 30);

    // Pagado en el mes calendario actual
    const now = todayDate();
    const curYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const paidThisMonthRows = app.pays.filter((p) => String(p.paid_at).startsWith(curYM));
    const paidThisMonth = round2(paidThisMonthRows.reduce((acc, p) => acc + toBase(p.amount, p.currency), 0));

    // Presupuesto mensual
    const budget = Number(app.settings.monthly_budget) || 0;
    const remainingCommitted = round2(Math.max(0, monthlyTotal - paidThisMonth));
    const budgetPct = budget > 0 ? Math.round((monthlyTotal / budget) * 100) : 0;

    // Agrupación por categoría (reconciliada al centavo con monthlyTotal)
    const catMap = new Map();
    for (const item of monthlyItems) {
      const cat = item.sub.category || 'Otros';
      catMap.set(cat, round2((catMap.get(cat) || 0) + item.monthlyBase));
    }
    const categories = [...catMap.entries()]
      .map(([label, value]) => ({
        label,
        value,
        share: monthlyTotal > 0 ? Math.round((value / monthlyTotal) * 100) : 0
      }))
      .sort((a, b) => b.value - a.value);

    // Serie histórica últimos 5 meses + mes actual proyectado
    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const historyLabels = [];
    const historyPaid = [];
    const historyEstimated = [];
    for (let i = 4; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      historyLabels.push(monthNames[d.getMonth()]);
      const sum = round2(
        app.pays
          .filter((p) => String(p.paid_at).startsWith(ym))
          .reduce((acc, p) => acc + toBase(p.amount, p.currency), 0)
      );
      historyPaid.push(sum);
      historyEstimated.push(i === 0 ? monthlyTotal : sum);
    }

    // Próximas 4 semanas de cobros
    const weekLabels = ['Días 1–7', 'Días 8–14', 'Días 15–21', 'Días 22–30'];
    const weekTotals = [0, 0, 0, 0];
    for (const s of active) {
      const d = daysUntil(s.next_payment);
      const amt = toBase(s.amount, s.currency);
      if (d <= 7) weekTotals[0] = round2(weekTotals[0] + amt);
      else if (d <= 14) weekTotals[1] = round2(weekTotals[1] + amt);
      else if (d <= 21) weekTotals[2] = round2(weekTotals[2] + amt);
      else if (d <= 30) weekTotals[3] = round2(weekTotals[3] + amt);
    }

    // Proyección acumulada 6 meses
    const projLabels = [];
    const projValues = [];
    for (let i = 0; i < 6; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      projLabels.push(monthNames[d.getMonth()]);
      projValues.push(round2(monthlyTotal * (i + 1)));
    }

    // Desglose por moneda original
    const byCurrency = {};
    for (const s of active) {
      const mOrig = round2(Number(s.amount) * (CYCLE_MONTH_FACTOR[s.billing_cycle] || 1));
      byCurrency[s.currency] = round2((byCurrency[s.currency] || 0) + mOrig);
    }

    return {
      base,
      active,
      paused,
      monthlyTotal,
      annualTotal,
      upcoming7,
      upcoming7Total,
      upcoming30,
      paidThisMonth,
      paidThisMonthCount: paidThisMonthRows.length,
      budget,
      budgetPct,
      remainingCommitted,
      categories,
      historyLabels,
      historyPaid,
      historyEstimated,
      weekLabels,
      weekTotals,
      projLabels,
      projValues,
      byCurrency
    };
  }

  /* ==================== Notificaciones tipo Sonner (Emil Kowalski) ==================== */
  const activeToasts = new Map();

  function toast(message, options = {}) {
    const container = $('#toaster');
    if (!container) return;
    const id = `t-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const el = document.createElement('div');
    el.className = 'toast-item';
    el.innerHTML = `<span>${esc(message)}</span>${
      options.actionLabel ? `<button class="toast-action" type="button">${esc(options.actionLabel)}</button>` : ''
    }`;
    container.appendChild(el);

    requestAnimationFrame(() => {
      el.dataset.mounted = 'true';
    });

    const duration = options.duration || 3600;
    let remaining = duration;
    let startedAt = Date.now();
    let timer = null;

    const close = () => {
      if (timer) clearTimeout(timer);
      activeToasts.delete(id);
      el.dataset.closing = 'true';
      setTimeout(() => el.remove(), 220);
    };

    const startTimer = () => {
      startedAt = Date.now();
      timer = setTimeout(close, remaining);
    };

    const pauseTimer = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      remaining = Math.max(400, remaining - (Date.now() - startedAt));
    };

    el.addEventListener('mouseenter', pauseTimer);
    el.addEventListener('mouseleave', startTimer);

    const btn = el.querySelector('.toast-action');
    if (btn && typeof options.onAction === 'function') {
      btn.addEventListener('click', () => {
        options.onAction();
        close();
      });
    }

    activeToasts.set(id, { pauseTimer, startTimer });
    startTimer();
  }

  document.addEventListener('visibilitychange', () => {
    activeToasts.forEach((t) => (document.hidden ? t.pauseTimer() : t.startTimer()));
  });

  /* ==================== Renderizado de estado de conexión y sidebar ==================== */
  function updateChrome() {
    const c = app.conn;
    const dot = $('#conn-dot');
    const label = $('#conn-label');
    const meta = $('#conn-meta');
    const syncBtn = $('#sidebar-sync-btn');
    const offlineBanner = $('#offline-banner');
    const offlineText = $('#offline-banner-text');

    if (c.syncing) {
      dot.className = 'status-dot syncing';
      label.textContent = 'Sincronizando…';
      meta.textContent = `${c.pendingCount} cambio(s) en cola`;
      syncBtn.hidden = true;
    } else if (!c.online) {
      dot.className = 'status-dot offline';
      label.textContent = 'Sin conexión';
      meta.textContent = c.pendingCount > 0
        ? `${c.pendingCount} cambio(s) guardados en IndexedDB`
        : 'Operando desde caché e IndexedDB';
      syncBtn.hidden = true;
    } else {
      dot.className = 'status-dot';
      const engine = c.mode === 'api' ? 'SQLite API' : c.mode === 'supabase' ? 'Supabase' : 'IndexedDB local';
      label.textContent = c.pendingCount > 0 ? `En línea · ${c.pendingCount} pend.` : `En línea · ${engine}`;
      meta.textContent = c.lastSync ? `Sincronizado ${fmtShortTime(c.lastSync)}` : 'Almacenamiento local listo';
      syncBtn.hidden = !(c.pendingCount > 0 && c.mode !== 'local');
    }

    offlineBanner.hidden = c.online;
    if (!c.online) {
      offlineText.textContent = c.pendingCount > 0
        ? `Sin conexión. Tienes ${c.pendingCount} cambio(s) en IndexedDB pendientes de sincronización automática.`
        : 'Sin conexión a internet. Puedes crear, editar o marcar pagos y se sincronizarán al reconectar.';
    }

    // Contador en la navegación solo si hay cobros en los próximos 7 días
    const dueCount = app.subs.filter((s) => s.status === 'active' && daysUntil(s.next_payment) <= 7).length;
    const badge = $('#nav-due-count');
    if (badge) badge.textContent = dueCount > 0 ? String(dueCount) : '';

    // Sincronizar selector de moneda en sidebar
    const switcher = $('#currency-switcher');
    if (switcher) switcher.value = app.settings.base_currency || 'MXN';

    // Marcar elemento activo de navegación
    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      if (btn.dataset.view === app.view) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    const titles = {
      overview: 'Resumen',
      list: 'Suscripciones',
      analytics: 'Análisis y pagos',
      settings: 'Ajustes y PWA'
    };
    const mt = $('#mobile-title');
    if (mt) mt.textContent = titles[app.view] || 'Recurrente';
  }

  /* ==================== Vistas ==================== */
  function render() {
    updateChrome();
    const root = $('#view-root');
    if (!root) return;

    if (app.view === 'overview') renderOverview(root);
    else if (app.view === 'list') renderList(root);
    else if (app.view === 'analytics') renderAnalytics(root);
    else if (app.view === 'settings') renderSettings(root);
  }

  /* ---------- 1. Vista Resumen (Overview) ---------- */
  function renderOverview(root) {
    const m = computeMetrics();
    const finding = m.active.length === 0
      ? 'No tienes suscripciones activas registradas. Agrega la primera para calcular tu compromiso mensual.'
      : m.upcoming7.length > 0
        ? `${m.upcoming7.length} cobro${m.upcoming7.length === 1 ? '' : 's'} en los próximos 7 días suman ${fmtMoney(m.upcoming7Total, m.base)} · ${m.budget > 0 ? `${m.budgetPct}% del presupuesto mensual` : `${m.active.length} activas`}.`
        : `Sin cobros en los próximos 7 días · ${m.active.length} suscripciones activas${m.budget > 0 ? ` (${m.budgetPct}% del presupuesto)` : ''}.`;

    const overBudget = m.budget > 0 && m.monthlyTotal > m.budget;
    const budgetDeltaHtml = m.budget > 0
      ? (overBudget
          ? `<span class="neg">+${fmtMoney(round2(m.monthlyTotal - m.budget), m.base)}</span> sobre tu límite`
          : `${m.budgetPct}% de ${fmtMoney(m.budget, m.base)}`)
      : `${m.active.length} activas · ${m.paused.length} pausadas`;

    // Limitar la tabla de próximos cobros a 4 filas para equilibrar altura exacta con el panel de presupuesto
    const upcomingRows = m.active.slice(0, 4);

    root.innerHTML = `
      <div class="title-row">
        <div class="title-block">
          <h1>Resumen</h1>
          <p class="title-finding">${esc(finding)}</p>
        </div>
        <div class="title-actions">
          <span class="stamp">Tasa ${esc(m.base)} · ${esc(app.rates.source)}</span>
          <button class="btn btn-primary" type="button" data-action="new-sub">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.25v9.5M3.25 8h9.5" stroke-linecap="round"/></svg>
            Nueva suscripción
          </button>
        </div>
      </div>

      <div class="grid-12">
        <section class="panel panel-kpi-chart span-12" aria-label="Indicadores y tendencia">
          <div class="kpi-tabs" role="tablist" aria-label="Serie del gráfico">
            <button class="kpi-tab" role="tab" type="button" data-kpi-tab="monthly" aria-selected="${app.overviewTab === 'monthly'}">
              <span class="kpi-tab-label">Gasto mensual</span>
              <span class="kpi-tab-value is-lead">${fmtMoney(m.monthlyTotal, m.base)}</span>
              <span class="kpi-tab-sub">${budgetDeltaHtml}</span>
            </button>
            <button class="kpi-tab" role="tab" type="button" data-kpi-tab="upcoming" aria-selected="${app.overviewTab === 'upcoming'}">
              <span class="kpi-tab-label">Cobros en 7 días</span>
              <span class="kpi-tab-value">${fmtMoney(m.upcoming7Total, m.base)}</span>
              <span class="kpi-tab-sub">${m.upcoming7.length} ${m.upcoming7.length === 1 ? 'servicio pendiente' : 'servicios pendientes'}</span>
            </button>
            <button class="kpi-tab" role="tab" type="button" data-kpi-tab="annual" aria-selected="${app.overviewTab === 'annual'}">
              <span class="kpi-tab-label">Proyección anual</span>
              <span class="kpi-tab-value">${fmtMoney(m.annualTotal, m.base)}</span>
              <span class="kpi-tab-sub">${m.active.length} activas convertidas a ${esc(m.base)}</span>
            </button>
            <button class="kpi-tab" role="tab" type="button" data-kpi-tab="paid" aria-selected="${app.overviewTab === 'paid'}">
              <span class="kpi-tab-label">Pagado este mes</span>
              <span class="kpi-tab-value">${fmtMoney(m.paidThisMonth, m.base)}</span>
              <span class="kpi-tab-sub">${m.paidThisMonthCount} ${m.paidThisMonthCount === 1 ? 'pago registrado' : 'pagos registrados'}</span>
            </button>
          </div>

          <div class="chart-body">
            <div class="chart-head">
              <h3 id="overview-chart-title"></h3>
              <span class="panel-meta" id="overview-chart-meta"></span>
            </div>
            <div class="chart-wrap" id="overview-chart"></div>
            <div class="chart-foot">
              <span id="overview-chart-note"></span>
              <span>Moneda base: ${esc(m.base)}</span>
            </div>
          </div>
        </section>
      </div>

      <div class="grid-12">
        <section class="section-block span-7" aria-labelledby="upcoming-heading">
          <div class="section-head">
            <h2 id="upcoming-heading">Próximos cobros</h2>
            <button class="card-link" type="button" data-view-jump="list">
              Ver todas (${app.subs.length})
              <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>
          ${upcomingRows.length ? `
            <div class="cards-grid-2">
              ${upcomingRows.map((s) => {
                const baseAmt = toBase(s.amount, s.currency);
                const showConverted = s.currency !== m.base;
                return `
                  <article class="sub-card">
                    <div class="sub-card-top">
                      <div class="sub-identity">
                        ${renderServiceLogo(s.name)}
                        <div class="sub-text">
                          <span class="sub-name">${esc(s.name)}</span>
                          <span class="sub-subline">${esc(s.category)} · ${CYCLES[s.billing_cycle]}</span>
                        </div>
                      </div>
                      ${dueBadge(s)}
                    </div>

                    <div class="sub-card-price">
                      <span class="sub-card-amount">${fmtMoney(s.amount, s.currency)}</span>
                      ${showConverted ? `<span class="sub-card-converted">≈ ${fmtMoney(baseAmt, m.base)}</span>` : `<span class="sub-card-cycle">${CYCLES[s.billing_cycle]}</span>`}
                    </div>

                    <div class="sub-card-foot">
                      <span class="sub-card-date">${esc(s.next_payment)}</span>
                      <button class="action-link" type="button" data-pay="${esc(s.id)}">Registrar pago</button>
                    </div>
                  </article>
                `;
              }).join('')}
            </div>
          ` : `
            <div class="panel empty-state">
              <h3>Sin cobros programados</h3>
              <p>Registra tus suscripciones para ver qué cargos vencen primero.</p>
              <button class="btn btn-primary btn-sm" type="button" data-action="new-sub">Agregar suscripción</button>
            </div>
          `}
        </section>

        <section class="panel panel-stretch span-5" aria-labelledby="budget-heading">
          <div class="panel-head">
            <h2 id="budget-heading">Presupuesto mensual</h2>
            <button class="card-link" type="button" data-view-jump="settings">
              Ajustar límite
              <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>

          <div class="budget-section">
            <div class="chart-wrap" id="overview-plan-chart"></div>
            <div class="budget-legend">
              <span class="legend-item"><span class="legend-swatch" style="background:var(--chart-1)"></span>Pagado (${fmtMoney(m.paidThisMonth, m.base)})</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#b7cef0"></span>Por cobrar (${fmtMoney(m.remainingCommitted, m.base)})</span>
            </div>
          </div>

          <div class="cat-subhead">
            <h3>Gasto por categoría</h3>
            <span class="panel-meta">Equivalente mensual</span>
          </div>
          <div class="chart-wrap" id="overview-cat-chart"></div>
        </section>
      </div>
    `;

    drawOverviewCharts(m);
  }

  function drawOverviewCharts(m) {
    const chartEl = $('#overview-chart');
    const titleEl = $('#overview-chart-title');
    const metaEl = $('#overview-chart-meta');
    const noteEl = $('#overview-chart-note');
    const moneyFmt = (v) => fmtMoney(v, m.base, 0);
    const moneyDec = (v) => fmtMoney(v, m.base, 2);

    if (chartEl && window.Charts) {
      if (app.overviewTab === 'monthly') {
        titleEl.textContent = 'Evolución del gasto mensual y mes en curso';
        metaEl.textContent = m.budget > 0 ? `Límite mensual: ${fmtMoney(m.budget, m.base)}` : 'Últimos 5 meses';
        noteEl.textContent = 'Las columnas anteriores suman pagos registrados; la columna actual refleja el gasto mensual comprometido.';
        Charts.bars(chartEl, {
          labels: m.historyLabels,
          values: m.historyEstimated,
          highlight: m.historyEstimated.length - 1,
          height: 184,
          format: moneyDec,
          tickFormat: moneyFmt,
          reference: m.budget > 0 ? { value: m.budget, label: `Límite ${moneyFmt(m.budget)}` } : undefined
        });
      } else if (app.overviewTab === 'upcoming') {
        titleEl.textContent = 'Agenda de cobros en los próximos 30 días';
        metaEl.textContent = `${m.upcoming30.length} cobros próximos`;
        noteEl.textContent = 'La primera barra agrupa los cargos con vencimiento en los próximos 7 días.';
        Charts.bars(chartEl, {
          labels: m.weekLabels,
          values: m.weekTotals,
          highlight: 0,
          height: 184,
          format: moneyDec,
          tickFormat: moneyFmt
        });
      } else if (app.overviewTab === 'annual') {
        titleEl.textContent = 'Proyección acumulada a 6 meses';
        metaEl.textContent = `${fmtMoney(m.annualTotal, m.base)} estimados al año`;
        noteEl.textContent = 'El tramo punteado proyecta el gasto acumulado si mantienes tus suscripciones activas actuales.';
        Charts.line(chartEl, {
          labels: m.projLabels,
          series: [{ name: 'Acumulado', values: m.projValues }],
          height: 184,
          today: 0,
          todayLabel: 'Mes actual',
          endLabel: true,
          format: moneyDec,
          tickFormat: moneyFmt
        });
      } else {
        titleEl.textContent = 'Pagos registrados por mes';
        metaEl.textContent = `${app.pays.length} movimientos en historial`;
        noteEl.textContent = 'Incluye únicamente cobros confirmados manualmente con "Registrar pago".';
        Charts.bars(chartEl, {
          labels: m.historyLabels,
          values: m.historyPaid,
          highlight: m.historyPaid.length - 1,
          height: 184,
          format: moneyDec,
          tickFormat: moneyFmt
        });
      }
    }

    const planEl = $('#overview-plan-chart');
    if (planEl && window.Charts) {
      const cap = m.budget > 0 ? m.budget : Math.max(m.monthlyTotal, 1);
      Charts.plan(planEl, [{
        label: 'Compromiso del mes',
        planned: cap,
        spent: m.paidThisMonth,
        committed: m.remainingCommitted
      }], { format: moneyDec, scale: 'row' });
    }

    const catEl = $('#overview-cat-chart');
    if (catEl && window.Charts) {
      const topCats = m.categories.slice(0, 5);
      if (topCats.length) {
        Charts.barList(catEl, topCats.map((c) => ({ label: c.label, value: c.value })), {
          format: moneyDec,
          thin: true
        });
      } else {
        catEl.innerHTML = '<p class="panel-meta">Sin categorías activas todavía.</p>';
      }
    }
  }

  /* ---------- 2. Vista Suscripciones (List) ---------- */
  function renderList(root) {
    const m = computeMetrics();
    const cats = [...new Set(app.subs.map((s) => s.category || 'Otros'))].sort();

    let rows = app.subs.filter((s) => {
      if (app.filters.status !== 'all' && s.status !== app.filters.status) return false;
      if (app.filters.category !== 'all' && s.category !== app.filters.category) return false;
      if (app.filters.q) {
        const q = app.filters.q.toLowerCase();
        const hay = `${s.name} ${s.category} ${s.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    rows.sort((a, b) => {
      if (app.filters.sort === 'amount_desc') return monthlyEquivalentBase(b) - monthlyEquivalentBase(a);
      if (app.filters.sort === 'name') return a.name.localeCompare(b.name, 'es');
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      return String(a.next_payment).localeCompare(String(b.next_payment));
    });

    root.innerHTML = `
      <div class="title-row">
        <div class="title-block">
          <h1>Suscripciones</h1>
          <p class="title-finding">${m.active.length} activas (${fmtMoney(m.monthlyTotal, m.base)}/mes) · ${m.paused.length} pausadas</p>
        </div>
        <div class="title-actions">
          <button class="btn" type="button" data-action="export-csv">Exportar CSV</button>
          <button class="btn btn-primary" type="button" data-action="new-sub">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.25v9.5M3.25 8h9.5" stroke-linecap="round"/></svg>
            Nueva suscripción
          </button>
        </div>
      </div>

      <div class="toolbar">
        <div class="search-box">
          <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg>
          <input class="input" id="filter-search" type="search" value="${esc(app.filters.q)}" placeholder="Buscar servicio o nota…" aria-label="Buscar suscripciones">
        </div>

        <div class="segmented" role="group" aria-label="Filtrar por estado">
          <button type="button" data-filter-status="all" aria-pressed="${app.filters.status === 'all'}">Todas</button>
          <button type="button" data-filter-status="active" aria-pressed="${app.filters.status === 'active'}">Activas</button>
          <button type="button" data-filter-status="paused" aria-pressed="${app.filters.status === 'paused'}">Pausadas</button>
        </div>

        <select class="select" id="filter-category" aria-label="Filtrar por categoría">
          <option value="all">Todas las categorías</option>
          ${cats.map((c) => `<option value="${esc(c)}" ${app.filters.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>

        <select class="select" id="filter-sort" aria-label="Ordenar suscripciones">
          <option value="next_payment" ${app.filters.sort === 'next_payment' ? 'selected' : ''}>Próximo cobro</option>
          <option value="amount_desc" ${app.filters.sort === 'amount_desc' ? 'selected' : ''}>Mayor gasto mensual</option>
          <option value="name" ${app.filters.sort === 'name' ? 'selected' : ''}>Nombre A–Z</option>
        </select>

        <span class="toolbar-spacer"></span>
        <span class="stamp">${rows.length} de ${app.subs.length}</span>
      </div>

      <section aria-label="Listado de suscripciones">
        ${rows.length ? `
          <div class="cards-grid-3">
            ${rows.map((s) => {
              const monthlyBase = monthlyEquivalentBase(s);
              const showEquiv = s.status === 'active' && (s.currency !== m.base || s.billing_cycle !== 'monthly');
              return `
                <article class="sub-card ${s.status === 'paused' ? 'is-paused' : ''}">
                  <div class="sub-card-top">
                    <div class="sub-identity">
                      ${renderServiceLogo(s.name)}
                      <div class="sub-text">
                        <span class="sub-name">${esc(s.name)}</span>
                        <span class="sub-subline">${esc(s.category)} · ${CYCLES[s.billing_cycle]}</span>
                      </div>
                    </div>
                    ${dueBadge(s)}
                  </div>

                  <div class="sub-card-price">
                    <span class="sub-card-amount">${fmtMoney(s.amount, s.currency)}</span>
                    ${showEquiv
                      ? `<span class="sub-card-converted">${fmtMoney(monthlyBase, m.base)}/mes</span>`
                      : `<span class="sub-card-cycle">${s.status === 'paused' ? 'Pausada' : 'Cobro mensual'}</span>`}
                  </div>

                  <p class="sub-card-note">${esc(s.notes || `Próximo cobro el ${s.next_payment}`)}</p>

                  <div class="sub-card-foot">
                    <span class="sub-card-date">${esc(s.next_payment)}</span>
                    <div class="row-actions">
                      ${s.status === 'active' ? `<button class="action-link" type="button" data-pay="${esc(s.id)}">Pagar</button>` : ''}
                      <button class="action-icon" type="button" data-toggle-pause="${esc(s.id)}" title="${s.status === 'active' ? 'Pausar' : 'Reanudar'}" aria-label="${s.status === 'active' ? 'Pausar' : 'Reanudar'} ${esc(s.name)}">
                        ${s.status === 'active'
                          ? '<svg viewBox="0 0 16 16"><path d="M6 4v8M10 4v8" stroke-linecap="round"/></svg>'
                          : '<svg viewBox="0 0 16 16"><path d="M5.5 3.5 12 8l-6.5 4.5z" stroke-linejoin="round"/></svg>'}
                      </button>
                      <button class="action-icon" type="button" data-edit="${esc(s.id)}" title="Editar" aria-label="Editar ${esc(s.name)}">
                        <svg viewBox="0 0 16 16"><path d="M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-2.8.8.8-2.8z" stroke-linejoin="round"/></svg>
                      </button>
                      <button class="action-icon" type="button" data-del="${esc(s.id)}" title="Eliminar" aria-label="Eliminar ${esc(s.name)}">
                        <svg viewBox="0 0 16 16"><path d="M3.5 4.5h9M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                      </button>
                    </div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="panel empty-state">
            <h3>${app.subs.length ? 'Ninguna suscripción coincide con los filtros' : 'Aún no registras suscripciones'}</h3>
            <p>${app.subs.length ? 'Ajusta la búsqueda o limpia los filtros activos para ver la lista completa.' : 'Empieza registrando tus servicios mensuales o anuales.'}</p>
            ${app.subs.length
              ? '<button class="btn btn-sm" type="button" data-action="clear-filters">Limpiar filtros</button>'
              : '<button class="btn btn-primary btn-sm" type="button" data-action="new-sub">Registrar primera suscripción</button>'}
          </div>
        `}
      </section>
    `;
  }

  /* ---------- 3. Vista Análisis, Divisas e Historial (Analytics) ---------- */
  function renderAnalytics(root) {
    const m = computeMetrics();
    const rateUSD = m.base === 'USD' ? 1 : (1 / (app.rates.rates.USD || 0.05));
    const rateEUR = m.base === 'EUR' ? 1 : (1 / (app.rates.rates.EUR || 0.046));
    const rateMXN = m.base === 'MXN' ? 1 : (1 / (app.rates.rates.MXN || 20));

    const pairs = [
      { code: 'USD', label: 'Dólar estadounidense', val: rateUSD },
      { code: 'EUR', label: 'Euro', val: rateEUR },
      { code: 'MXN', label: 'Peso mexicano', val: rateMXN }
    ].filter((p) => p.code !== m.base);

    const totalPaidAll = round2(app.pays.reduce((acc, p) => acc + toBase(p.amount, p.currency), 0));

    root.innerHTML = `
      <div class="title-row">
        <div class="title-block">
          <h1>Análisis y pagos</h1>
          <p class="title-finding">${app.pays.length} pagos históricos suman ${fmtMoney(totalPaidAll, m.base)} · Conversión activa con ${esc(app.rates.source)}</p>
        </div>
        <div class="title-actions">
          <button class="btn" type="button" data-action="refresh-rates">Actualizar divisas</button>
          <button class="btn" type="button" data-action="export-csv">Exportar CSV</button>
        </div>
      </div>

      <div class="grid-12">
        <section class="panel span-6" aria-labelledby="cat-full-heading">
          <div class="panel-head">
            <h2 id="cat-full-heading">Distribución mensual por categoría</h2>
            <span class="panel-meta">${fmtMoney(m.monthlyTotal, m.base)} / mes</span>
          </div>
          <div class="chart-wrap" id="analytics-cat-chart"></div>
        </section>

        <section class="panel span-6" aria-labelledby="rates-heading">
          <div class="panel-head">
            <h2 id="rates-heading">API de tipos de cambio en tiempo real</h2>
            <span class="pill ${app.rates.stale ? 'warn' : 'pos'}">${app.rates.stale ? 'Caché offline' : 'En vivo'}</span>
          </div>
          <div class="rates-list">
            ${pairs.map((p) => `
              <div class="rate-row">
                <div>
                  <div class="rate-pair">1 ${p.code} a ${esc(m.base)}</div>
                  <div class="rate-sub">${p.label}</div>
                </div>
                <div class="rate-val">${fmtMoney(p.val, m.base, 2)}</div>
              </div>
            `).join('')}
          </div>
          <div class="currency-breakdown">
            <div class="panel-meta">Compromiso mensual por moneda original</div>
            ${Object.keys(m.byCurrency).length ? Object.entries(m.byCurrency).map(([cur, val]) => `
              <div class="currency-line">
                <span>Facturado en ${esc(cur)}</span>
                <strong>${fmtMoney(val, cur)}${cur !== m.base ? ` (${fmtMoney(toBase(val, cur), m.base)})` : ''}</strong>
              </div>
            `).join('') : '<span class="panel-meta">Sin suscripciones activas.</span>'}
            <span class="panel-meta">Fuente: ${esc(app.rates.source)} · ${fmtShortTime(app.rates.fetched_at)}</span>
          </div>
        </section>
      </div>

      <div class="grid-12">
        <section class="section-block span-12" aria-labelledby="hist-heading">
          <div class="section-head">
            <h2 id="hist-heading">Historial de pagos</h2>
            <span class="panel-meta">${app.pays.length} registros</span>
          </div>
          ${app.pays.length ? `
            <div class="cards-grid-3">
              ${app.pays.slice(0, 40).map((p) => `
                <article class="pay-card">
                  <div class="pay-card-top">
                    <div class="sub-identity">
                      ${renderServiceLogo(p.name || 'S')}
                      <div class="sub-text">
                        <span class="sub-name">${esc(p.name || 'Suscripción eliminada')}</span>
                        <span class="sub-subline">${esc(p.category || 'Otros')}</span>
                      </div>
                    </div>
                    <div style="text-align:right">
                      <span class="amt-primary">${fmtMoney(p.amount, p.currency)}</span>
                      ${p.currency !== m.base ? `<span class="amt-sub">≈ ${fmtMoney(toBase(p.amount, p.currency), m.base)}</span>` : ''}
                    </div>
                  </div>
                  <div class="pay-card-foot">
                    <span class="sub-card-date">Pagado el ${esc(p.paid_at)}</span>
                    <button class="action-icon" type="button" data-del-pay="${esc(p.id)}" title="Eliminar registro" aria-label="Eliminar pago de ${esc(p.name)}">
                      <svg viewBox="0 0 16 16"><path d="M3.5 4.5h9M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                  </div>
                </article>
              `).join('')}
            </div>
          ` : `
            <div class="panel empty-state">
              <h3>Sin pagos registrados todavía</h3>
              <p>Cuando confirmes un cobro con "Registrar pago", el movimiento aparecerá aquí automáticamente.</p>
            </div>
          `}
        </section>
      </div>
    `;

    const catEl = $('#analytics-cat-chart');
    if (catEl && window.Charts) {
      if (m.categories.length) {
        Charts.barList(catEl, m.categories.map((c) => ({ label: `${c.label} (${c.share}%)`, value: c.value })), {
          format: (v) => fmtMoney(v, m.base, 2),
          thin: false
        });
      } else {
        catEl.innerHTML = '<p class="panel-meta">Agrega suscripciones activas para analizar el gasto por categoría.</p>';
      }
    }
  }

  /* ---------- 4. Vista Ajustes y Diagnóstico PWA (Settings) ---------- */
  function renderSettings(root) {
    const c = app.conn;
    const notifPerm = 'Notification' in window ? Notification.permission : 'unsupported';
    const notifBadge = notifPerm === 'granted'
      ? '<span class="pill pos">Permitidas</span>'
      : notifPerm === 'denied'
        ? '<span class="pill neg">Bloqueadas</span>'
        : '<span class="pill">Sin activar</span>';

    const engineName = c.mode === 'api'
      ? 'Node.js + SQLite (REST API)'
      : c.mode === 'supabase'
        ? 'Supabase PostgreSQL'
        : 'IndexedDB local (Offline)';

    root.innerHTML = `
      <div class="title-row">
        <div class="title-block">
          <h1>Ajustes y PWA</h1>
          <p class="title-finding">Presupuesto, alertas locales, diagnóstico offline e instalación en tu dispositivo.</p>
        </div>
      </div>

      <div class="settings-sections">
        <section class="settings-row" aria-labelledby="set-budget-h">
          <div class="settings-label">
            <h2 id="set-budget-h">Presupuesto y moneda base</h2>
            <p>Unifica todas tus suscripciones en MXN, USD o EUR usando la API de tipos de cambio y define un tope mensual de control.</p>
          </div>
          <form class="settings-panel" id="settings-form">
            <div class="field-grid-2">
              <div class="field">
                <label for="s-currency">Moneda base</label>
                <select class="select" id="s-currency" name="base_currency">
                  <option value="MXN" ${app.settings.base_currency === 'MXN' ? 'selected' : ''}>MXN · Peso mexicano</option>
                  <option value="USD" ${app.settings.base_currency === 'USD' ? 'selected' : ''}>USD · Dólar</option>
                  <option value="EUR" ${app.settings.base_currency === 'EUR' ? 'selected' : ''}>EUR · Euro</option>
                </select>
              </div>
              <div class="field">
                <label for="s-budget">Presupuesto mensual límite</label>
                <input class="input num" id="s-budget" name="monthly_budget" type="number" min="0" step="10" value="${Number(app.settings.monthly_budget) || 0}">
              </div>
            </div>
            <div class="field">
              <label for="s-alert">Anticipación para marcar "próximo cobro" (días)</label>
              <input class="input num" id="s-alert" name="alert_days" type="number" min="1" max="30" value="${Number(app.settings.alert_days) || 5}">
              <span class="field-hint">Las suscripciones dentro de esta ventana se destacan en Resumen y en el contador lateral.</span>
            </div>
            <div class="settings-actions">
              <button class="btn btn-primary" type="submit">Guardar preferencias</button>
            </div>
          </form>
        </section>

        <section class="settings-row" aria-labelledby="set-notif-h">
          <div class="settings-label">
            <h2 id="set-notif-h">Recordatorios de cobro</h2>
            <p>Usa la Web Notifications API del navegador para avisarte cuando una suscripción esté por renovarse.</p>
          </div>
          <div class="settings-panel">
            <div class="switch-row">
              <div class="switch-copy">
                <strong>Notificaciones locales ${notifBadge}</strong>
                <p>Envía un aviso cuando abras la app y existan cargos en tu ventana de alerta.</p>
              </div>
              <button class="toggle" id="notif-toggle" type="button" role="switch" aria-checked="${app.settings.notifications_enabled && notifPerm === 'granted'}" aria-label="Activar notificaciones locales"></button>
            </div>
            <div class="settings-actions">
              <button class="btn btn-sm" type="button" data-action="test-notif">Probar notificación</button>
              <button class="btn btn-sm" type="button" data-action="share-summary">Compartir resumen</button>
            </div>
          </div>
        </section>

        <section class="settings-row" aria-labelledby="set-pwa-h">
          <div class="settings-label">
            <h2 id="set-pwa-h">Almacenamiento, offline y sincronización</h2>
            <p>Estado en tiempo real de IndexedDB, la cola de sincronización y el Service Worker registrado.</p>
          </div>
          <div class="settings-panel">
            <div class="diag-grid">
              <div class="diag-item">
                <span>Base de datos activa</span>
                <strong>${esc(engineName)}</strong>
              </div>
              <div class="diag-item">
                <span>Conectividad</span>
                <strong>${c.online ? 'En línea' : 'Sin conexión (Offline)'}</strong>
              </div>
              <div class="diag-item">
                <span>Cola offline (IndexedDB)</span>
                <strong>${c.pendingCount} pendiente${c.pendingCount === 1 ? '' : 's'}</strong>
              </div>
              <div class="diag-item">
                <span>Service Worker</span>
                <strong>${esc(app.swStatus)}</strong>
              </div>
            </div>
            <div class="settings-actions">
              <button class="btn btn-sm" type="button" data-action="sync-now">Sincronizar ahora</button>
              <button class="btn btn-sm" type="button" data-action="export-json">Respaldar JSON</button>
              <button class="btn btn-sm" type="button" data-action="export-csv">Exportar CSV</button>
              <button class="btn btn-sm" type="button" data-action="seed-sample">Restaurar ejemplo</button>
              ${c.mode === 'api' ? '<a class="btn btn-sm" href="/db" target="_blank" rel="noopener">Monitor SQLite en vivo</a>' : ''}
              ${(!isStandalone() && (app.deferredInstallPrompt || isIOS())) ? '<button class="btn btn-sm btn-primary" type="button" data-action="install-pwa">Instalar aplicación</button>' : ''}
              <button class="btn btn-sm btn-danger btn-hold" id="hold-reset-btn" type="button">
                <span>Mantener para vaciar datos</span>
                <span class="btn-hold-fill" aria-hidden="true">Vaciando…</span>
              </button>
            </div>
            <p class="field-hint">${isStandalone()
              ? 'Recurrente ya está instalada y ejecutándose como aplicación independiente.'
              : isIOS()
                ? 'En iPhone/iPad: ábrela en Safari y toca Compartir → Agregar a inicio (o usa el botón "Instalar aplicación" para ver los pasos).'
                : 'Instalación: en Chrome/Edge usa el botón "Instalar aplicación"; en iOS Safari toca Compartir → Agregar a inicio.'}</p>
          </div>
        </section>
      </div>
    `;

    bindHoldToReset();
  }

  /* ==================== Patrón Hold-to-delete (Emil Kowalski) ==================== */
  function bindHoldToReset() {
    const btn = $('#hold-reset-btn');
    if (!btn) return;
    let holdTimer = null;

    const startHold = () => {
      if (holdTimer) return;
      btn.classList.add('is-holding');
      holdTimer = setTimeout(async () => {
        holdTimer = null;
        btn.classList.remove('is-holding');
        const snap = await API.resetAll();
        app.subs = snap.subscriptions;
        app.pays = snap.payments;
        render();
        toast('Se vaciaron las suscripciones y el historial.');
      }, 1500);
    };

    const cancelHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      btn.classList.remove('is-holding');
    };

    btn.addEventListener('pointerdown', startHold);
    btn.addEventListener('pointerup', cancelHold);
    btn.addEventListener('pointerleave', cancelHold);
    btn.addEventListener('pointercancel', cancelHold);
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') startHold();
    });
    btn.addEventListener('keyup', cancelHold);
  }

  /* ==================== Modal de suscripción (selector visual con logos) ==================== */
  const PLACEHOLDER_LOGO_SVG = `<svg viewBox="0 0 24 24" style="width:16px;height:16px" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></svg>`;
  const CUSTOM_LOGO_SVG = `<svg viewBox="0 0 24 24" style="width:15px;height:15px" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;

  function updateModalLogoPreview(nameOrBrand) {
    const box = $('#f-logo-preview');
    if (!box) return;
    const svg = Catalog && Catalog.getLogoSVG(nameOrBrand);
    box.innerHTML = svg || PLACEHOLDER_LOGO_SVG;
  }

  function setServiceMenuOpen(open) {
    const menu = $('#service-select-menu');
    const trigger = $('#service-select-trigger');
    if (!menu || !trigger) return;
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      renderServiceMenuOptions($('#f-service-filter')?.value || '');
      setTimeout(() => $('#f-service-filter')?.focus(), 20);
    }
  }

  function renderServiceMenuOptions(query = '') {
    const list = $('#service-menu-list');
    if (!list || !Catalog) return;
    const q = String(query || '').trim().toLowerCase();
    const selectedId = $('#f-service-select')?.value || '';
    const groups = Catalog.groupedByCategory();

    let html = '';
    let matchCount = 0;

    for (const [cat, items] of groups) {
      const filtered = q
        ? items.filter((s) => `${s.name} ${cat} ${s.brand}`.toLowerCase().includes(q))
        : items;
      if (!filtered.length) continue;
      matchCount += filtered.length;
      html += `<div class="service-group-title">${esc(cat)}</div>`;
      html += filtered.map((s) => {
        const logo = Catalog.getLogoSVG(s.brand) || PLACEHOLDER_LOGO_SVG;
        return `
          <button
            class="service-opt"
            type="button"
            role="option"
            data-service-option="${esc(s.id)}"
            aria-selected="${selectedId === s.id}"
          >
            <span class="service-opt-logo" aria-hidden="true">${logo}</span>
            <span class="service-opt-name">${esc(s.name)}</span>
            <span class="service-opt-price">${fmtMoney(s.amount, s.currency, 0)}/${CYCLE_SHORT[s.billing_cycle] || 'mes'}</span>
          </button>
        `;
      }).join('');
    }

    if (matchCount === 0 && q) {
      html += `<div class="service-empty">No se encontró "${esc(query)}" en el catálogo.</div>`;
    }

    html += `
      <div class="service-group-title">Personalizado</div>
      <button
        class="service-opt"
        type="button"
        role="option"
        data-service-option="__custom__"
        aria-selected="${selectedId === '__custom__'}"
      >
        <span class="service-opt-logo" aria-hidden="true">${CUSTOM_LOGO_SVG}</span>
        <span class="service-opt-name">Otro servicio no listado…</span>
        <span class="service-opt-price">Manual</span>
      </button>
    `;

    list.innerHTML = html;
  }

  function applyServiceSelection(val, { autofill = true } = {}) {
    const form = $('#sub-form');
    const hidden = $('#f-service-select');
    const labelEl = $('#f-service-label');
    const customWrap = $('#custom-name-wrap');
    const hint = $('#f-service-hint');
    $('#form-error').textContent = '';

    hidden.value = val;

    if (val === '__custom__') {
      labelEl.textContent = 'Otro servicio no listado…';
      labelEl.classList.remove('is-placeholder');
      customWrap.hidden = false;
      if (autofill) form.elements.name.value = '';
      updateModalLogoPreview(form.elements.name.value || '');
      hint.textContent = 'Escribe el nombre exacto del servicio personalizado.';
      setServiceMenuOpen(false);
      if (autofill) setTimeout(() => $('#f-name')?.focus(), 30);
      return;
    }

    const preset = Catalog && Catalog.findById(val);
    if (preset) {
      labelEl.textContent = preset.name;
      labelEl.classList.remove('is-placeholder');
      customWrap.hidden = true;
      form.elements.name.value = preset.name;
      if (autofill) {
        form.elements.category.value = preset.category;
        form.elements.currency.value = preset.currency;
        form.elements.billing_cycle.value = preset.billing_cycle;
        if (!app.editingId || !form.elements.amount.value) {
          form.elements.amount.value = preset.amount;
        }
      }
      updateModalLogoPreview(preset.brand);
      hint.textContent = `Prellenado para ${preset.name} (${fmtMoney(preset.amount, preset.currency)}). Puedes ajustar el monto si tu plan difiere.`;
      setServiceMenuOpen(false);
    } else {
      labelEl.textContent = 'Selecciona un servicio…';
      labelEl.classList.add('is-placeholder');
      customWrap.hidden = true;
      updateModalLogoPreview('');
      hint.textContent = 'Al elegir un servicio se completan categoría, moneda y monto de referencia para evitar errores.';
    }
  }

  function openSubModal(sub = null) {
    app.editingId = sub ? sub.id : null;
    const dlg = $('#sub-dialog');
    const form = $('#sub-form');
    const filterInput = $('#f-service-filter');

    $('#dialog-title').textContent = sub ? 'Editar suscripción' : 'Nueva suscripción';
    $('#dialog-submit').textContent = sub ? 'Guardar cambios' : 'Guardar suscripción';
    $('#form-error').textContent = '';

    form.reset();
    if (filterInput) filterInput.value = '';
    setServiceMenuOpen(false);

    const defaults = sub || {
      name: '',
      amount: '',
      currency: app.settings.base_currency || 'MXN',
      billing_cycle: 'monthly',
      next_payment: API.todayISO(),
      category: 'Streaming',
      status: 'active',
      notes: ''
    };
    ['name', 'amount', 'currency', 'billing_cycle', 'next_payment', 'category', 'status', 'notes'].forEach((k) => {
      if (form.elements[k]) form.elements[k].value = defaults[k] ?? '';
    });

    renderServiceMenuOptions('');

    if (sub) {
      const match = Catalog && Catalog.findByName(sub.name);
      if (match) {
        applyServiceSelection(match.id, { autofill: false });
        $('#f-service-hint').textContent = 'Servicio del catálogo verificado. Puedes ajustar el monto o fecha de tu plan.';
      } else {
        applyServiceSelection('__custom__', { autofill: false });
        updateModalLogoPreview(sub.name);
      }
    } else {
      applyServiceSelection('', { autofill: false });
    }

    dlg.showModal();
    setTimeout(() => $('#service-select-trigger')?.focus(), 40);
  }

  function closeSubModal() {
    setServiceMenuOpen(false);
    const dlg = $('#sub-dialog');
    if (dlg.open) dlg.close();
  }

  /* ==================== Drawer móvil ==================== */
  function setDrawerOpen(open) {
    const sidebar = $('#sidebar');
    const backdrop = $('#drawer-backdrop');
    const btn = $('#mobile-menu-btn');
    sidebar.classList.toggle('is-open', open);
    backdrop.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
  }

  /* ==================== Exportación local/remota ==================== */
  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCSV() {
    const header = 'Nombre,Categoría,Monto,Moneda,Frecuencia,Próximo cobro,Estado,Notas';
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = app.subs.map((s) => [
      s.name, s.category, s.amount, s.currency, s.billing_cycle, s.next_payment, s.status, s.notes || ''
    ].map(csvEsc).join(','));
    downloadBlob('\uFEFF' + [header, ...rows].join('\r\n'), `recurrente-${API.todayISO()}.csv`, 'text/csv;charset=utf-8');
    toast('Archivo CSV descargado.');
  }

  function exportJSON() {
    const payload = JSON.stringify({
      exported_at: new Date().toISOString(),
      settings: app.settings,
      subscriptions: app.subs,
      payments: app.pays
    }, null, 2);
    downloadBlob(payload, `recurrente-respaldo-${API.todayISO()}.json`, 'application/json;charset=utf-8');
    toast('Respaldo JSON descargado.');
  }

  /* ==================== Notificaciones y Web Share ==================== */
  async function toggleNotifications() {
    if (!('Notification' in window)) {
      toast('Este navegador no soporta la API de Notificaciones.');
      return;
    }
    if (Notification.permission === 'denied') {
      toast('Las notificaciones están bloqueadas en la configuración del navegador.');
      return;
    }
    if (Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        toast('Permiso de notificaciones no concedido.');
        render();
        return;
      }
    }
    const nextEnabled = !app.settings.notifications_enabled;
    const res = await API.saveSettings({ ...app.settings, notifications_enabled: nextEnabled });
    app.settings = res.data;
    render();
    toast(nextEnabled ? 'Recordatorios activados.' : 'Recordatorios desactivados.');
  }

  async function sendTestNotification() {
    if (!('Notification' in window)) return toast('Notificaciones no disponibles.');
    if (Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return toast('Activa primero el permiso de notificaciones.');
    }
    const m = computeMetrics();
    const body = m.upcoming7.length
      ? `Tienes ${m.upcoming7.length} cobro(s) en los próximos 7 días por ${fmtMoney(m.upcoming7Total, m.base)}.`
      : `Tu gasto mensual estimado es de ${fmtMoney(m.monthlyTotal, m.base)}.`;
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification('Recurrente · Recordatorio de cobros', {
          body,
          icon: 'icon-192.png',
          badge: 'icon-192.png'
        });
        toast('Notificación de prueba enviada.');
        return;
      }
    }
    new Notification('Recurrente · Recordatorio de cobros', { body, icon: 'icon-192.png' });
    toast('Notificación de prueba enviada.');
  }

  async function shareSummary() {
    const m = computeMetrics();
    const text = `Recurrente · ${m.active.length} suscripciones activas · Gasto mensual: ${fmtMoney(m.monthlyTotal, m.base)} (${fmtMoney(m.annualTotal, m.base)}/año).`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Resumen de suscripciones · Recurrente', text });
        return;
      } catch {
        return;
      }
    }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      toast('Resumen copiado al portapapeles.');
    }
  }

  /* ==================== Eventos globales ==================== */
  document.addEventListener('click', async (e) => {
    const target = e.target.closest('button');
    if (!target) return;

    if (target.id === 'mobile-menu-btn') {
      setDrawerOpen(!$('#sidebar').classList.contains('is-open'));
      return;
    }

    if (target.id === 'mobile-add-btn' || target.dataset.action === 'new-sub') {
      openSubModal();
      return;
    }

    if (target.dataset.view) {
      app.view = target.dataset.view;
      setDrawerOpen(false);
      render();
      return;
    }

    if (target.dataset.viewJump) {
      app.view = target.dataset.viewJump;
      render();
      return;
    }

    if (target.dataset.kpiTab) {
      app.overviewTab = target.dataset.kpiTab;
      render();
      return;
    }

    if (target.dataset.filterStatus) {
      app.filters.status = target.dataset.filterStatus;
      render();
      return;
    }

    if (target.dataset.action === 'clear-filters') {
      app.filters = { q: '', status: 'all', category: 'all', sort: 'next_payment' };
      render();
      return;
    }

    if (target.dataset.edit) {
      const sub = app.subs.find((s) => s.id === target.dataset.edit);
      if (sub) openSubModal(sub);
      return;
    }

    if (target.dataset.pay) {
      const sub = app.subs.find((s) => s.id === target.dataset.pay);
      if (!sub) return;
      const res = await API.paySubscription(sub);
      app.subs = await Store.getAllSubscriptions();
      app.pays = await Store.getAllPayments();
      render();
      toast(
        res.queued
          ? `Pago de ${sub.name} guardado offline (pendiente de sincronizar).`
          : `Pago de ${sub.name} registrado. Próximo cobro: ${res.subscription.next_payment}.`
      );
      return;
    }

    if (target.dataset.togglePause) {
      const sub = app.subs.find((s) => s.id === target.dataset.togglePause);
      if (!sub) return;
      const nextStatus = sub.status === 'active' ? 'paused' : 'active';
      const res = await API.saveSubscription({ ...sub, status: nextStatus });
      app.subs = await Store.getAllSubscriptions();
      render();
      toast(nextStatus === 'paused' ? `${sub.name} pausada.` : `${sub.name} reactivada.${res.queued ? ' (En cola offline)' : ''}`);
      return;
    }

    if (target.dataset.del) {
      const sub = app.subs.find((s) => s.id === target.dataset.del);
      if (!sub) return;
      const backup = { ...sub };
      await API.deleteSubscription(sub.id);
      app.subs = await Store.getAllSubscriptions();
      app.pays = await Store.getAllPayments();
      render();
      toast(`${sub.name} eliminada.`, {
        actionLabel: 'Deshacer',
        duration: 5000,
        onAction: async () => {
          await API.saveSubscription(backup);
          app.subs = await Store.getAllSubscriptions();
          render();
          toast(`${backup.name} restaurada.`);
        }
      });
      return;
    }

    if (target.dataset.delPay) {
      const id = target.dataset.delPay;
      await API.deletePayment(id);
      app.pays = await Store.getAllPayments();
      render();
      toast('Registro de pago eliminado.');
      return;
    }

    if (target.dataset.action === 'export-csv') {
      exportCSV();
      return;
    }

    if (target.dataset.action === 'export-json') {
      exportJSON();
      return;
    }

    if (target.dataset.action === 'refresh-rates') {
      toast('Consultando API de tipos de cambio…');
      app.rates = await API.fetchExchangeRates(app.settings.base_currency, true);
      render();
      toast(`Tasas actualizadas (${app.rates.source}).`);
      return;
    }

    if (target.dataset.action === 'sync-now' || target.id === 'sidebar-sync-btn') {
      const res = await API.syncPending();
      if (res.offline) return toast('Sin conexión. Se sincronizará al volver internet.');
      if (res.localOnly) return toast('Ejecutando en modo local sin servidor remoto.');
      app.subs = await Store.getAllSubscriptions();
      app.pays = await Store.getAllPayments();
      app.settings = await Store.getSettings();
      render();
      toast(res.synced > 0 ? `${res.synced} cambio(s) sincronizados.` : 'Todo está sincronizado.');
      return;
    }

    if (target.dataset.action === 'seed-sample') {
      const snap = await API.seedSample();
      app.subs = snap.subscriptions;
      app.pays = snap.payments;
      app.settings = snap.settings;
      render();
      toast('Datos de ejemplo restaurados.');
      return;
    }

    if (target.id === 'notif-toggle') {
      await toggleNotifications();
      return;
    }

    if (target.dataset.action === 'test-notif') {
      await sendTestNotification();
      return;
    }

    if (target.dataset.action === 'share-summary') {
      await shareSummary();
      return;
    }

    if (target.id === 'install-pwa-btn' || target.dataset.action === 'install-pwa') {
      if (app.deferredInstallPrompt) {
        app.deferredInstallPrompt.prompt();
        const choice = await app.deferredInstallPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          toast('Recurrente se está instalando en tu dispositivo.');
          const btn = $('#install-pwa-btn');
          if (btn) btn.hidden = true;
        }
        app.deferredInstallPrompt = null;
        return;
      }
      if (isIOS() && !isStandalone()) {
        setDrawerOpen(false);
        openIOSInstallModal();
        return;
      }
      toast('Usa el menú de tu navegador para instalar o añadir a pantalla de inicio.');
      return;
    }

    if (target.id === 'ios-install-close' || target.id === 'ios-install-ok') {
      closeIOSInstallModal();
      return;
    }

    if (target.id === 'ios-copy-url-btn') {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(window.location.href);
          toast('Enlace copiado. Pégalo en Safari para instalar.');
        } else {
          toast(window.location.href);
        }
      } catch {
        toast('Copia el enlace desde la barra de direcciones.');
      }
      return;
    }

    if (target.id === 'apply-update-btn' && app.swWaiting) {
      app.swWaiting.postMessage({ type: 'SKIP_WAITING' });
      return;
    }

    if (target.id === 'service-select-trigger') {
      const isOpen = !$('#service-select-menu').hidden;
      setServiceMenuOpen(!isOpen);
      return;
    }

    if (target.dataset.serviceOption) {
      applyServiceSelection(target.dataset.serviceOption, { autofill: true });
      return;
    }

    if (target.id === 'dialog-close' || target.id === 'dialog-cancel') {
      closeSubModal();
    }
  });

  // Cerrar el menú de catálogo al hacer clic fuera del dropdown
  document.addEventListener('click', (e) => {
    const menu = $('#service-select-menu');
    if (menu && !menu.hidden && !e.target.closest('#service-dropdown')) {
      setServiceMenuOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    const menu = $('#service-select-menu');
    if (e.key === 'Escape' && menu && !menu.hidden) {
      e.preventDefault();
      setServiceMenuOpen(false);
      $('#service-select-trigger')?.focus();
    }
  });

  $('#drawer-backdrop').addEventListener('click', () => setDrawerOpen(false));

  // Filtros en vivo
  document.addEventListener('input', (e) => {
    if (e.target.id === 'filter-search') {
      app.filters.q = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = $('#filter-search');
      if (el) {
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    } else if (e.target.id === 'f-name') {
      updateModalLogoPreview(e.target.value);
    } else if (e.target.id === 'f-service-filter') {
      renderServiceMenuOptions(e.target.value);
    }
  });

  document.addEventListener('change', async (e) => {
    if (e.target.id === 'filter-category') {
      app.filters.category = e.target.value;
      render();
    } else if (e.target.id === 'filter-sort') {
      app.filters.sort = e.target.value;
      render();
    } else if (e.target.id === 'currency-switcher') {
      const base = e.target.value;
      const res = await API.saveSettings({ ...app.settings, base_currency: base });
      app.settings = res.data;
      app.rates = await API.fetchExchangeRates(base, false);
      render();
      toast(`Moneda base cambiada a ${base}.`);
    }
  });

  // Guardado del formulario modal
  $('#sub-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const raw = Object.fromEntries(new FormData(form));
    const amount = Number(raw.amount);
    const errEl = $('#form-error');
    const selVal = $('#f-service-select').value;

    if (!selVal) {
      errEl.textContent = 'Selecciona un servicio del catálogo (o elige "Otro servicio").';
      setServiceMenuOpen(true);
      return;
    }

    const preset = selVal !== '__custom__' && Catalog ? Catalog.findById(selVal) : null;
    const finalName = preset ? preset.name : String(raw.name || '').trim();

    if (!finalName) {
      errEl.textContent = 'Escribe el nombre del servicio personalizado.';
      $('#f-name').focus();
      return;
    }
    if (!Number.isFinite(amount) || amount < 0) {
      errEl.textContent = 'Ingresa un monto válido mayor o igual a 0.';
      $('#f-amount').focus();
      return;
    }
    if (!raw.next_payment) {
      errEl.textContent = 'Selecciona la fecha del próximo cobro.';
      $('#f-date').focus();
      return;
    }

    const payload = {
      name: finalName,
      amount,
      currency: raw.currency,
      billing_cycle: raw.billing_cycle,
      next_payment: raw.next_payment,
      category: raw.category,
      status: raw.status,
      notes: raw.notes,
      id: app.editingId || undefined
    };
    const res = await API.saveSubscription(payload);
    app.subs = await Store.getAllSubscriptions();
    closeSubModal();
    render();
    toast(
      res.queued
        ? `${payload.name} guardada en IndexedDB (se sincronizará al reconectar).`
        : app.editingId ? `${payload.name} actualizada.` : `${payload.name} agregada.`
    );
  });

  // Guardado de preferencias en Ajustes
  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'settings-form') return;
    e.preventDefault();
    const raw = Object.fromEntries(new FormData(e.target));
    const res = await API.saveSettings({
      ...app.settings,
      base_currency: raw.base_currency,
      monthly_budget: Number(raw.monthly_budget) || 0,
      alert_days: Math.max(1, Math.min(30, Number(raw.alert_days) || 5))
    });
    app.settings = res.data;
    app.rates = await API.fetchExchangeRates(app.settings.base_currency, false);
    render();
    toast(res.queued ? 'Preferencias guardadas offline.' : 'Preferencias guardadas.');
  });

  // Cerrar modales al hacer clic en el fondo
  $('#sub-dialog').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeSubModal();
  });

  const iosDialog = $('#ios-install-dialog');
  if (iosDialog) {
    iosDialog.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeIOSInstallModal();
    });
  }

  /* ==================== Detección PWA iOS / Standalone ==================== */
  function isIOS() {
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function getIOSEnvironment() {
    const ua = navigator.userAgent || '';
    const isInApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger|Twitter|Telegram|Snapchat|LinkedInApp/i.test(ua);
    const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !isInApp && !isOtherBrowser;
    const isSecure = window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    return { isInApp, isOtherBrowser, isSafari, isSecure };
  }

  function syncInstallButtonVisibility() {
    const btn = $('#install-pwa-btn');
    if (!btn) return;
    if (isStandalone()) {
      btn.hidden = true;
      return;
    }
    btn.hidden = !(app.deferredInstallPrompt || isIOS());
  }

  function openIOSInstallModal() {
    const dlg = $('#ios-install-dialog');
    const alertBox = $('#ios-install-alert');
    if (!dlg) return;
    const env = getIOSEnvironment();
    if (alertBox) {
      const notes = [];
      if (env.isInApp) {
        notes.push('Detectamos que abriste la app dentro de un navegador integrado (ej. WhatsApp o Instagram). Ese visor oculta "Agregar a inicio": copia el enlace y ábrelo en Safari.');
      } else if (env.isOtherBrowser) {
        notes.push('Estás en un navegador alterno en iOS. Si no ves "Agregar a inicio" en el menú Compartir, abre este enlace en Safari.');
      }
      if (!env.isSecure) {
        notes.push('Estás accediendo por HTTP sin cifrar. Para instalarla como PWA completa en iOS con modo offline, ábrela desde tu URL HTTPS (Render).');
      }
      if (notes.length) {
        alertBox.textContent = notes.join(' ');
        alertBox.hidden = false;
      } else {
        alertBox.hidden = true;
      }
    }
    dlg.showModal();
  }

  function closeIOSInstallModal() {
    const dlg = $('#ios-install-dialog');
    if (dlg && dlg.open) dlg.close();
  }

  // Re-renderizar gráficos al redimensionar la ventana
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (app.view === 'overview' || app.view === 'analytics') render();
    }, 140);
  });

  /* ==================== PWA: Instalación, Service Worker y Recuperación Online ==================== */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    app.deferredInstallPrompt = e;
    syncInstallButtonVisibility();
    if (app.view === 'settings') render();
  });

  window.addEventListener('appinstalled', () => {
    app.deferredInstallPrompt = null;
    syncInstallButtonVisibility();
    toast('Recurrente instalada correctamente.');
  });

  window.addEventListener('online', async () => {
    toast('Conexión recuperada. Verificando cambios pendientes…');
    const res = await API.syncPending();
    if (res.synced > 0) {
      app.subs = await Store.getAllSubscriptions();
      app.pays = await Store.getAllPayments();
      app.settings = await Store.getSettings();
      toast(`${res.synced} cambio(s) sincronizados automáticamente.`);
    }
    app.rates = await API.fetchExchangeRates(app.settings.base_currency, false);
    render();
  });

  window.addEventListener('offline', () => {
    toast('Sin conexión. Modo offline activo con IndexedDB.');
    updateChrome();
  });

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
      app.swStatus = 'No soportado';
      return;
    }
    navigator.serviceWorker.register('sw.js').then((reg) => {
      app.swStatus = reg.active ? 'Activo (caché lista)' : 'Instalando…';
      if (reg.waiting) {
        app.swWaiting = reg.waiting;
        $('#update-banner').hidden = false;
      }
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener('statechange', () => {
          if (next.state === 'installed' && navigator.serviceWorker.controller) {
            app.swWaiting = next;
            $('#update-banner').hidden = false;
          } else if (next.state === 'activated') {
            app.swStatus = 'Activo (caché lista)';
            if (app.view === 'settings') render();
          }
        });
      });
    }).catch(() => {
      app.swStatus = 'Requiere HTTP/HTTPS';
    });

    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    });

    navigator.serviceWorker.addEventListener('message', async (e) => {
      if (e.data && e.data.type === 'SYNC_REQUESTED') {
        const res = await API.syncPending();
        if (res.synced > 0) {
          app.subs = await Store.getAllSubscriptions();
          app.pays = await Store.getAllPayments();
          render();
          toast(`${res.synced} cambio(s) sincronizados en segundo plano.`);
        }
      }
    });
  }

  /* ==================== Arranque ==================== */
  API.subscribe((conn) => {
    app.conn = conn;
    updateChrome();
  });

  async function init() {
    registerServiceWorker();
    syncInstallButtonVisibility();

    // Atajos del manifest.json (#nueva, #suscripciones, #analisis)
    const hash = window.location.hash;
    if (hash === '#suscripciones') app.view = 'list';
    else if (hash === '#analisis') app.view = 'analytics';

    try {
      const data = await API.loadAll();
      app.subs = data.subscriptions || [];
      app.pays = data.payments || [];
      app.settings = data.settings || { ...Store.DEFAULT_SETTINGS };
      app.rates = await API.fetchExchangeRates(app.settings.base_currency, false);
    } catch (err) {
      console.error(err);
      toast('Error inicializando datos locales.');
    }

    // Esperar a que Geist termine de cargar para que las mediciones SVG de charts.js sean exactas
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 700))]);
    }

    render();

    const splash = $('#app-splash');
    if (splash) splash.classList.add('is-hidden');

    if (hash === '#nueva') openSubModal();
  }

  init();
})();

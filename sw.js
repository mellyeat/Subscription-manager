const VERSION = 'v2.0.4';
const SHELL_CACHE = `recurrente-shell-${VERSION}`;
const RUNTIME_CACHE = `recurrente-runtime-${VERSION}`;
const API_CACHE = `recurrente-api-${VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './manifest.json',
  './js/catalog.js',
  './js/charts.js',
  './js/storage.js',
  './js/api.js',
  './js/app.js',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

/* 1. Instalación: precarga del App Shell completo */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL))
  );
});

/* 2. Activación: limpieza de versiones anteriores de caché */
self.addEventListener('activate', (event) => {
  const valid = new Set([SHELL_CACHE, RUNTIME_CACHE, API_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !valid.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* 3. Actualización controlada desde la interfaz */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

/* 4. Estrategias de caché según tipo de solicitud */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // No interceptar llamadas directas a Supabase Auth/REST ni el visor/stream SQLite en vivo
  if (url.hostname.endsWith('supabase.co')) return;
  if (url.origin === self.location.origin && (
    url.pathname === '/db' ||
    url.pathname === '/db/' ||
    url.pathname === '/db-viewer.html' ||
    url.pathname.startsWith('/api/db/')
  )) return;

  // Estrategia A: Network-First con fallback a caché para API REST y tipos de cambio externos
  const isApi = url.pathname.startsWith('/api/') ||
    url.hostname === 'open.er-api.com' ||
    url.hostname === 'api.frankfurter.app';

  if (isApi) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(API_CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => {
          if (cached) return cached;
          return new Response(JSON.stringify({ offline: true, error: 'Sin conexión' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
          });
        }))
    );
    return;
  }

  // Estrategia B: Stale-While-Revalidate para fuentes de Google Fonts
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then((cache) =>
        cache.match(req).then((hit) => {
          const network = fetch(req).then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          }).catch(() => hit);
          return hit || network;
        })
      )
    );
    return;
  }

  // Estrategia C: Activos estáticos propios
  // HTML/CSS/JS usan Network-First con fallback a caché para evitar desfases entre versiones al actualizar;
  // iconos e imágenes usan Cache-First para carga instantánea.
  if (url.origin === self.location.origin) {
    const isCode = req.mode === 'navigate' || /\.(html|css|js|json)$/i.test(url.pathname) || url.pathname === '/';
    if (isCode) {
      event.respondWith(
        fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => {
            if (hit) return hit;
            if (req.mode === 'navigate') return caches.match('./index.html');
            return undefined;
          }))
      );
      return;
    }

    event.respondWith(
      caches.match(req).then((hit) => {
        const network = fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        }).catch(() => hit);
        return hit || network;
      })
    );
  }
});

/* 5. Background Sync: notifica a la ventana para vaciar la cola de IndexedDB */
self.addEventListener('sync', (event) => {
  if (event.tag === 'recurrente-sync') {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        clients.forEach((c) => c.postMessage({ type: 'SYNC_REQUESTED' }));
      })
    );
  }
});

/* 6. Click en notificaciones locales de recordatorio */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients.length > 0) return clients[0].focus();
      return self.clients.openWindow('./index.html');
    })
  );
});

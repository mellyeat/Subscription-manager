# Recurrente · Monitor de Suscripciones (PWA Full-Stack Offline-First)

Aplicación Web Progresiva (PWA) para controlar suscripciones recurrentes, presupuesto mensual, próximos cobros, historial de pagos y conversión de divisas en tiempo real (`MXN`, `USD`, `EUR`), con soporte completo **sin conexión (Offline-First)** y sincronización automática al recuperar internet.

## Arquitectura del proyecto

- **Frontend (`index.html`, `styles.css`, `js/app.js`, `js/charts.js`)**:
  - Interfaz adaptable a escritorio, tablet y móvil con diseño *Achromatic Ledger* (`Geist`, cifras tabulares, un único tono de datos `#1d5fbf`).
  - Gráficos SVG interactivos nativos sin librerías pesadas (`Charts.bars`, `Charts.line`, `Charts.plan`, `Charts.barList`).
  - Microinteracciones responsivas (`scale(0.97)` al presionar, transiciones interrumpibles tipo Sonner con botón **Deshacer**, botón *mantener presionado para vaciar* con `clip-path`, soporte `prefers-reduced-motion`).
- **Backend y Base de Datos (`server.js`, `schema.sql`)**:
  - Servidor HTTP en **Node.js (>= 22.5)** sin dependencias externas con base de datos relacional **SQLite (`node:sqlite`)** persistida en `data/recurrente.db`.
  - API REST completa (`/api/subscriptions`, `/api/payments`, `/api/settings`, `/api/sync`, `/api/rates`, `/api/export`, `/api/health`).
  - Compatibilidad dual con **Supabase PostgreSQL + RLS** (`schema.sql` + `config.js`).
- **Almacenamiento Offline y Sincronización (`js/storage.js`, `js/api.js`)**:
  - Base de datos local **IndexedDB (`RecurrenteDB`)** con stores `subscriptions`, `payments`, `settings`, `rates` y `sync_queue`.
  - Todas las operaciones CRUD funcionan sin internet, se encolan en `sync_queue` y se envían automáticamente a `POST /api/sync` al recuperar conexión (más soporte de *Background Sync*).
- **Integración de APIs**:
  - **API externa de tipos de cambio en tiempo real**: `open.er-api.com` (con respaldo automático a `api.frankfurter.app`) y caché local en SQLite e IndexedDB para uso offline.
  - **Web Platform APIs**: `ServiceWorker`, `IndexedDB`, `BeforeInstallPrompt`, `Web Notifications API`, `Web Share API` y descarga de archivos `CSV`/`JSON`.
- **PWA (`manifest.json`, `sw.js`)**:
  - Manifiesto completo con iconos `192x192`, `512x512`, `maskable` y `shortcuts`.
  - Service Worker con tres estrategias de caché: **Cache-First** (App Shell), **Stale-While-Revalidate** (fuentes) y **Network-First con fallback** (API y divisas), además de banner de actualización controlada (`SKIP_WAITING`).

## Ejecución local

Requisitos: **Node.js 22.5 o superior** (sin necesidad de instalar paquetes `npm`).

```bash
node server.js
```

Abre en tu navegador: `http://localhost:3000`

## Pruebas automatizadas

```bash
node test-api.js
```

Verifica CRUD completo, registro de pagos atómico, sincronización offline por lotes (`POST /api/sync`), API de tipos de cambio (`GET /api/rates`), exportación CSV y bloqueo de seguridad (`404` en archivos internos y headers HTTP).

## Cómo comprobar el modo offline y la instalación PWA

1. Abre `http://localhost:3000` en Chrome o Edge.
2. En DevTools → **Application → Service Workers**, comprueba que `sw.js` está **activated and running**.
3. Activa la casilla **Offline** en DevTools → Network (o desconecta Wi-Fi).
4. Recarga la página, crea una suscripción o marca un pago: el banner indicará cambios guardados en **IndexedDB**.
5. Desactiva **Offline**: verás la sincronización automática hacia SQLite y el contador de pendientes regresar a `0`.
6. Para instalarla, haz clic en **Instalar aplicación** en la barra lateral (o desde el icono de instalación en la barra de direcciones).

## Despliegue online con HTTPS

### Opción A: Render (recomendada, incluye Backend Node + SQLite + HTTPS gratis)
1. Sube este repositorio a GitHub.
2. En [render.com](https://render.com), selecciona **New → Blueprint** y conecta tu repositorio (detectará `render.yaml` automáticamente).
3. Render compilará y publicará la PWA con certificado **HTTPS** automático y URL pública `https://<tu-app>.onrender.com`.

### Opción B: GitHub Pages / Vercel / Netlify + Supabase (estático con HTTPS)
1. Crea un proyecto gratuito en [supabase.com](https://supabase.com) y ejecuta `schema.sql` en el **SQL Editor**.
2. Coloca `SUPABASE_URL` y `SUPABASE_ANON_KEY` en `config.js`.
3. Publica la carpeta en GitHub Pages, Vercel o Netlify (todos proveen HTTPS por defecto).

// Configuración de conexión de Recurrente PWA.
// 1. Por defecto se conecta automáticamente al backend Node.js + SQLite (/api) cuando está disponible.
// 2. Si prefieres despliegue estático + Supabase, completa SUPABASE_URL y SUPABASE_ANON_KEY.
// 3. Sin conexión o sin servidor, opera 100% offline con IndexedDB y sincroniza al reconectar.
window.APP_CONFIG = {
  API_BASE: "",           // Vacío = mismo origen (/api). O URL pública ej. https://recurrente-api.onrender.com
  SUPABASE_URL: "",       // Opcional: ej. https://abcdxyz.supabase.co
  SUPABASE_ANON_KEY: ""   // Opcional: clave "anon public" de Supabase (segura con RLS)
};

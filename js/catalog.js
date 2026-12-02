/* ==========================================================================
   Recurrente · Catálogo de servicios reales y logotipos SVG offline-first
   Mitiga errores humanos al dar de alta suscripciones (nombre, categoría,
   moneda y monto sugerido prellenados automáticamente).
   ========================================================================== */
(() => {
  const SERVICES = [
    // Streaming
    { id: 'netflix-estandar', name: 'Netflix Estándar', brand: 'netflix', category: 'Streaming', amount: 219, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'netflix-premium', name: 'Netflix Premium', brand: 'netflix', category: 'Streaming', amount: 299, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'disney-plus', name: 'Disney+', brand: 'disney', category: 'Streaming', amount: 219, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'max-hbo', name: 'Max', brand: 'max', category: 'Streaming', amount: 199, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'amazon-prime', name: 'Amazon Prime', brand: 'prime', category: 'Servicios', amount: 899, currency: 'MXN', billing_cycle: 'yearly' },
    { id: 'youtube-premium', name: 'YouTube Premium', brand: 'youtube', category: 'Streaming', amount: 139, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'apple-tv', name: 'Apple TV+', brand: 'apple', category: 'Streaming', amount: 129, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'crunchyroll', name: 'Crunchyroll', brand: 'crunchyroll', category: 'Streaming', amount: 119, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'paramount-plus', name: 'Paramount+', brand: 'paramount', category: 'Streaming', amount: 109, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'vix-premium', name: 'ViX Premium', brand: 'vix', category: 'Streaming', amount: 119, currency: 'MXN', billing_cycle: 'monthly' },

    // Música
    { id: 'spotify-individual', name: 'Spotify Individual', brand: 'spotify', category: 'Música', amount: 129, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'spotify-duo', name: 'Spotify Duo', brand: 'spotify', category: 'Música', amount: 169, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'spotify-familiar', name: 'Spotify Familiar', brand: 'spotify', category: 'Música', amount: 199, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'apple-music', name: 'Apple Music', brand: 'applemusic', category: 'Música', amount: 129, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'youtube-music', name: 'YouTube Music', brand: 'youtube', category: 'Música', amount: 109, currency: 'MXN', billing_cycle: 'monthly' },

    // Software e IA
    { id: 'chatgpt-plus', name: 'ChatGPT Plus', brand: 'openai', category: 'Software', amount: 20, currency: 'USD', billing_cycle: 'monthly' },
    { id: 'github-copilot', name: 'GitHub Copilot Pro', brand: 'github', category: 'Software', amount: 10, currency: 'USD', billing_cycle: 'monthly' },
    { id: 'claude-pro', name: 'Claude Pro', brand: 'claude', category: 'Software', amount: 20, currency: 'USD', billing_cycle: 'monthly' },
    { id: 'notion-plus', name: 'Notion Plus', brand: 'notion', category: 'Software', amount: 10, currency: 'USD', billing_cycle: 'monthly' },
    { id: 'figma-pro', name: 'Figma Professional', brand: 'figma', category: 'Software', amount: 15, currency: 'USD', billing_cycle: 'monthly' },
    { id: 'adobe-cc', name: 'Adobe Creative Cloud', brand: 'adobe', category: 'Software', amount: 599, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'microsoft-365', name: 'Microsoft 365', brand: 'microsoft', category: 'Software', amount: 129, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'canva-pro', name: 'Canva Pro', brand: 'canva', category: 'Software', amount: 149, currency: 'MXN', billing_cycle: 'monthly' },

    // Nube
    { id: 'icloud-50', name: 'iCloud+ 50 GB', brand: 'icloud', category: 'Nube', amount: 17, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'icloud-200', name: 'iCloud+ 200 GB', brand: 'icloud', category: 'Nube', amount: 49, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'google-one', name: 'Google One 200 GB', brand: 'google', category: 'Nube', amount: 49, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'dropbox-plus', name: 'Dropbox Plus', brand: 'dropbox', category: 'Nube', amount: 11.99, currency: 'USD', billing_cycle: 'monthly' },

    // Juegos
    { id: 'xbox-gamepass', name: 'Xbox Game Pass', brand: 'xbox', category: 'Juegos', amount: 249, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'ps-plus', name: 'PlayStation Plus', brand: 'playstation', category: 'Juegos', amount: 10, currency: 'USD', billing_cycle: 'monthly' },
    { id: 'nintendo-online', name: 'Nintendo Switch Online', brand: 'nintendo', category: 'Juegos', amount: 500, currency: 'MXN', billing_cycle: 'yearly' },

    // Salud
    { id: 'smartfit-black', name: 'Smart Fit Plan Black', brand: 'smartfit', category: 'Salud', amount: 599, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'smartfit-smart', name: 'Smart Fit Plan Smart', brand: 'smartfit', category: 'Salud', amount: 449, currency: 'MXN', billing_cycle: 'monthly' },

    // Educación
    { id: 'duolingo-super', name: 'Duolingo Super', brand: 'duolingo', category: 'Educación', amount: 149, currency: 'MXN', billing_cycle: 'monthly' },
    { id: 'platzi-expert', name: 'Platzi Expert', brand: 'platzi', category: 'Educación', amount: 299, currency: 'MXN', billing_cycle: 'monthly' }
  ];

  // Logotipos vectoriales SVG reales y reconocibles (100% offline, nítidos en cualquier pantalla)
  const LOGOS = {
    netflix: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#141414"/>
      <path d="M10.5 7h3.2l4.6 12.6V7h3.2v18h-3.2L13.7 12.4V25h-3.2V7z" fill="#E50914"/>
      <path d="M10.5 7h3.2l7.8 18h-3.2L10.5 7z" fill="#FF1F2B"/>
    </svg>`,

    spotify: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#1DB954"/>
      <path d="M9.2 12.6c4.2-1.2 9.8-.9 13.7 1.3" fill="none" stroke="#111111" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M10.4 16.5c3.5-1 8-.7 11.2 1.1" fill="none" stroke="#111111" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M11.4 20.1c2.8-.7 6.3-.5 8.9.9" fill="none" stroke="#111111" stroke-width="1.7" stroke-linecap="round"/>
    </svg>`,

    icloud: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#1D7AF2"/>
      <path d="M11.2 22h10.2a4.1 4.1 0 0 0 .6-8.15A5.5 5.5 0 0 0 11.4 12.6 4.4 4.4 0 0 0 11.2 22z" fill="#FFFFFF"/>
    </svg>`,

    github: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#181717"/>
      <path d="M16 7.5a8.5 8.5 0 0 0-2.69 16.57c.43.08.58-.18.58-.41v-1.45c-2.37.51-2.87-1.14-2.87-1.14-.39-.98-.95-1.24-.95-1.24-.77-.53.06-.52.06-.52.86.06 1.31.88 1.31.88.76 1.3 2 .93 2.49.71.08-.55.3-.93.54-1.14-1.89-.22-3.88-.95-3.88-4.21 0-.93.33-1.69.88-2.29-.09-.22-.38-1.08.08-2.25 0 0 .72-.23 2.35.87a8.18 8.18 0 0 1 4.28 0c1.63-1.1 2.35-.87 2.35-.87.46 1.17.17 2.03.08 2.25.55.6.88 1.36.88 2.29 0 3.27-1.99 3.99-3.89 4.2.31.26.58.78.58 1.58v2.34c0 .23.15.49.59.41A8.5 8.5 0 0 0 16 7.5z" fill="#FFFFFF"/>
    </svg>`,

    openai: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#10A37F"/>
      <g fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="16" cy="16" r="3.2"/>
        <path d="M16 7.5a3.7 3.7 0 0 1 3.5 2.5l-1.9 3.3"/>
        <path d="M23.4 11.7a3.7 3.7 0 0 1-.4 4.3l-3.8 0"/>
        <path d="M23.4 20.3a3.7 3.7 0 0 1-3.9 1.8l-1.9-3.3"/>
        <path d="M16 24.5a3.7 3.7 0 0 1-3.5-2.5l1.9-3.3"/>
        <path d="M8.6 20.3a3.7 3.7 0 0 1 .4-4.3l3.8 0"/>
        <path d="M8.6 11.7a3.7 3.7 0 0 1 3.9-1.8l1.9 3.3"/>
      </g>
    </svg>`,

    smartfit: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#181818"/>
      <path d="M8 18.5h4.2l2.1-6.5 3.1 9.5 2.3-5h4.3" fill="none" stroke="#F7B500" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="23.5" cy="11" r="2.2" fill="#F7B500"/>
    </svg>`,

    prime: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#00A8E1"/>
      <path d="M8 18.2c4.4 3.2 10.6 3.5 15.2.8" fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linecap="round"/>
      <path d="M20.6 17.6l3.2 1-1.3 3" fill="none" stroke="#FFFFFF" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="16" y="14.5" text-anchor="middle" fill="#FFFFFF" font-family="Geist, sans-serif" font-size="7.5" font-weight="700">prime</text>
    </svg>`,

    xbox: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#107C10"/>
      <path d="M10.5 10.5c2.2 1.4 4.1 3.3 5.5 5.5-1.6 2.1-3.4 4.2-5.4 5.7M21.5 10.5c-2.2 1.4-4.1 3.3-5.5 5.5 1.6 2.1 3.4 4.2 5.4 5.7" fill="none" stroke="#FFFFFF" stroke-width="2.3" stroke-linecap="round"/>
    </svg>`,

    youtube: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#FF0000"/>
      <path d="M13.2 11.4l8 4.6-8 4.6v-9.2z" fill="#FFFFFF"/>
    </svg>`,

    disney: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#113CCF"/>
      <path d="M7.5 17.5c2.5-5.5 10.8-7 15.2-1.8" fill="none" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M21 15v6M18 18h6" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>
      <text x="13" y="21.5" text-anchor="middle" fill="#FFFFFF" font-family="Georgia, serif" font-size="11" font-weight="700">D</text>
    </svg>`,

    max: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#002BE7"/>
      <text x="16" y="19.5" text-anchor="middle" fill="#FFFFFF" font-family="Geist, sans-serif" font-size="10.5" font-weight="700" letter-spacing="-0.03em">max</text>
    </svg>`,

    apple: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#141414"/>
      <path d="M19.8 16.5c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.6-1.3-.1-2.5.8-3.2.8-.7 0-1.7-.7-2.8-.7-1.4 0-2.8.8-3.5 2.1-1.5 2.6-.4 6.4 1.1 8.5.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7 1.3 0 1.7.7 2.8.7 1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4-.1 0-2.5-1-2.5-3.5z" fill="#FFFFFF"/>
      <path d="M17.8 10.4c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2z" fill="#FFFFFF"/>
    </svg>`,

    applemusic: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#FA243C"/>
      <path d="M13 21.5a2.1 2.1 0 1 1-4.2 0 2.1 2.1 0 0 1 4.2 0zm9.2-1.8a2.1 2.1 0 1 1-4.2 0 2.1 2.1 0 0 1 4.2 0z" fill="#FFFFFF"/>
      <path d="M13 21.5V11.2l9.2-2v10.5" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,

    crunchyroll: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#F47521"/>
      <circle cx="17" cy="16" r="7.2" fill="#FFFFFF"/>
      <circle cx="19" cy="16" r="4.5" fill="#F47521"/>
      <circle cx="20.4" cy="14.3" r="1.4" fill="#FFFFFF"/>
    </svg>`,

    paramount: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#0064FF"/>
      <path d="M8.5 22l7.5-12.5L23.5 22h-15z" fill="#FFFFFF"/>
      <path d="M12.8 22l3.2-5.4 3.2 5.4h-6.4z" fill="#0064FF"/>
    </svg>`,

    vix: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#FF5A00"/>
      <text x="16" y="20" text-anchor="middle" fill="#FFFFFF" font-family="Geist, sans-serif" font-size="11" font-weight="700">ViX</text>
    </svg>`,

    claude: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#D97757"/>
      <path d="M16 8v16M8 16h16M10.4 10.4l11.2 11.2M21.6 10.4L10.4 21.6" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>
    </svg>`,

    notion: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#141414"/>
      <rect x="7" y="7" width="18" height="18" rx="2.5" fill="#FFFFFF"/>
      <path d="M12 21V11h2.2l3.6 6.2V11H20v10h-2.1l-3.7-6.4V21H12z" fill="#141414"/>
    </svg>`,

    figma: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#1E1E1E"/>
      <path d="M13 11.5a2.5 2.5 0 0 1 2.5-2.5H16v5h-.5A2.5 2.5 0 0 1 13 11.5z" fill="#F24E1E"/>
      <path d="M16 9h.5a2.5 2.5 0 0 1 0 5H16V9z" fill="#FF7262"/>
      <path d="M13 16.5a2.5 2.5 0 0 1 2.5-2.5H16v5h-.5A2.5 2.5 0 0 1 13 16.5z" fill="#A259FF"/>
      <circle cx="18.5" cy="16.5" r="2.5" fill="#1ABCFE"/>
      <path d="M13 21.5a2.5 2.5 0 0 1 2.5-2.5H16v2.5a2.5 2.5 0 0 1-5 0z" fill="#0ACF83"/>
    </svg>`,

    adobe: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#FA0F00"/>
      <path d="M18.3 8H24v16l-5.7-16zM13.7 8H8v16l5.7-16zM16 14l3.6 10h-2.6l-1.1-3.2h-2.6L16 14z" fill="#FFFFFF"/>
    </svg>`,

    microsoft: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#F3F4F6"/>
      <rect x="7" y="7" width="8" height="8" fill="#F25022"/>
      <rect x="17" y="7" width="8" height="8" fill="#7FBA00"/>
      <rect x="7" y="17" width="8" height="8" fill="#00A4EF"/>
      <rect x="17" y="17" width="8" height="8" fill="#FFB900"/>
    </svg>`,

    canva: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#00C4CC"/>
      <text x="16" y="21" text-anchor="middle" fill="#FFFFFF" font-family="Georgia, serif" font-size="14" font-weight="700" font-style="italic">C</text>
    </svg>`,

    google: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#FFFFFF"/>
      <rect x="0.5" y="0.5" width="31" height="31" rx="5.5" fill="none" stroke="#DFE4EC"/>
      <path d="M23.5 16.2c0-.6-.1-1.1-.2-1.7H16v3.2h4.2c-.2 1-.8 1.9-1.7 2.5v2.1h2.7c1.6-1.5 2.3-3.6 2.3-6.1z" fill="#4285F4"/>
      <path d="M16 24c2.2 0 4.1-.7 5.5-2l-2.7-2.1c-.7.5-1.7.8-2.8.8-2.1 0-4-1.4-4.6-3.4H8.6v2.2A8 8 0 0 0 16 24z" fill="#34A853"/>
      <path d="M11.4 17.3c-.2-.5-.3-1-.3-1.6s.1-1.1.3-1.6v-2.2H8.6A8 8 0 0 0 8 15.7c0 1.3.3 2.5.8 3.6l2.6-2z" fill="#FBBC05"/>
      <path d="M16 11.1c1.2 0 2.3.4 3.1 1.2l2.3-2.3A7.9 7.9 0 0 0 16 8a8 8 0 0 0-7.4 4.9l2.8 2.2c.6-2 2.5-4 4.6-4z" fill="#EA4335"/>
    </svg>`,

    dropbox: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#0061FF"/>
      <path d="M11.5 9l4.5 3-4.5 3L7 12l4.5-3zm9 0l4.5 3-4.5 3-4.5-3 4.5-3zM7 18l4.5-3 4.5 3-4.5 3L7 18zm13.5-3l4.5 3-4.5 3-4.5-3 4.5-3zm-9 7.2l4.5-3 4.5 3-4.5 3-4.5-3z" fill="#FFFFFF"/>
    </svg>`,

    playstation: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#003791"/>
      <text x="16" y="20" text-anchor="middle" fill="#FFFFFF" font-family="Geist, sans-serif" font-size="11" font-weight="700">PS+</text>
    </svg>`,

    nintendo: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#E60012"/>
      <path d="M11 9h3.5v14H11a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3zm6.5 0H21a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-3.5V9z" fill="none" stroke="#FFFFFF" stroke-width="1.8"/>
      <circle cx="11.2" cy="13.5" r="1.4" fill="#FFFFFF"/>
      <circle cx="20.8" cy="18.2" r="1.4" fill="#FFFFFF"/>
    </svg>`,

    duolingo: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#58CC02"/>
      <circle cx="12" cy="15.5" r="3.4" fill="#FFFFFF"/>
      <circle cx="20" cy="15.5" r="3.4" fill="#FFFFFF"/>
      <circle cx="12.6" cy="15.5" r="1.6" fill="#141414"/>
      <circle cx="19.4" cy="15.5" r="1.6" fill="#141414"/>
      <path d="M14.5 19.5L16 22l1.5-2.5z" fill="#FFB020"/>
    </svg>`,

    platzi: `<svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#121F3D"/>
      <path d="M16 7.5l7.5 7.5-5.5 5.5-2-2 3.5-3.5L16 11.5 11.5 16l4.5 4.5 2-2 2 2-4 4L8.5 17 16 7.5z" fill="#98CA3F"/>
    </svg>`
  };

  // Detecta el logotipo correspondiente a partir del nombre del servicio
  const KEYWORDS = [
    ['netflix', 'netflix'],
    ['spotify', 'spotify'],
    ['icloud', 'icloud'],
    ['github', 'github'],
    ['copilot', 'github'],
    ['chatgpt', 'openai'],
    ['openai', 'openai'],
    ['smart fit', 'smartfit'],
    ['smartfit', 'smartfit'],
    ['amazon', 'prime'],
    ['prime', 'prime'],
    ['xbox', 'xbox'],
    ['game pass', 'xbox'],
    ['youtube', 'youtube'],
    ['disney', 'disney'],
    ['max', 'max'],
    ['hbo', 'max'],
    ['apple music', 'applemusic'],
    ['apple', 'apple'],
    ['crunchyroll', 'crunchyroll'],
    ['paramount', 'paramount'],
    ['vix', 'vix'],
    ['claude', 'claude'],
    ['notion', 'notion'],
    ['figma', 'figma'],
    ['adobe', 'adobe'],
    ['microsoft', 'microsoft'],
    ['office', 'microsoft'],
    ['canva', 'canva'],
    ['google', 'google'],
    ['dropbox', 'dropbox'],
    ['playstation', 'playstation'],
    ['ps plus', 'playstation'],
    ['nintendo', 'nintendo'],
    ['duolingo', 'duolingo'],
    ['platzi', 'platzi']
  ];

  function detectBrand(name) {
    const low = String(name || '').toLowerCase().trim();
    if (!low) return null;
    for (const [kw, brand] of KEYWORDS) {
      if (low.includes(kw)) return brand;
    }
    return null;
  }

  function findByName(name) {
    const low = String(name || '').toLowerCase().trim();
    return SERVICES.find((s) => s.name.toLowerCase() === low) || null;
  }

  function findById(id) {
    return SERVICES.find((s) => s.id === id) || null;
  }

  function getLogoSVG(nameOrBrand) {
    if (LOGOS[nameOrBrand]) return LOGOS[nameOrBrand];
    const b = detectBrand(nameOrBrand);
    return b ? LOGOS[b] : null;
  }

  function groupedByCategory() {
    const order = ['Streaming', 'Música', 'Software', 'Nube', 'Juegos', 'Salud', 'Educación', 'Servicios'];
    const map = new Map();
    for (const cat of order) map.set(cat, []);
    for (const s of SERVICES) {
      if (!map.has(s.category)) map.set(s.category, []);
      map.get(s.category).push(s);
    }
    return [...map.entries()].filter(([, items]) => items.length > 0);
  }

  window.RecurrenteCatalog = {
    SERVICES,
    findByName,
    findById,
    detectBrand,
    getLogoSVG,
    groupedByCategory
  };
})();

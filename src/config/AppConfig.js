// ============================================
// Archivo: /src/config/AppConfig.js
// Configuración central de la webapp (ESM)
// - Detección de entorno (dev/prod)
// - Cálculo del base path (p. ej. "/intranet/")
// - API_BASE_URL robusta (apunta a <origin>/<base>/api/)
// - CDN de FullCalendar (incluye CSS)
// ============================================

/* eslint-disable no-console */

function ensureLeadingSlash(p) {
  if (!p) return '/';
  return p.startsWith('/') ? p : `/${p}`;
}

function ensureTrailingSlash(p) {
  if (!p) return '/';
  return p.endsWith('/') ? p : `${p}/`;
}

function normalizePathname(pathname) {
  // Devuelve un pathname normalizado tipo "/algo/" o "/"
  if (!pathname || pathname === '/') return '/';
  let p = ensureLeadingSlash(pathname);
  p = ensureTrailingSlash(p);
  return p;
}

/**
 * Intenta determinar el "base path" de la app:
 * - Si existe <base href="..."> en index.html, lo usa.
 * - Si no, toma el primer segmento del pathname (p. ej., "/intranet/").
 */
function computeAppBasePath() {
  try {
    const baseEl = document.querySelector('base[href]');
    if (baseEl) {
      const u = new URL(baseEl.getAttribute('href'), location.origin);
      return normalizePathname(u.pathname);
    }
  } catch (_) {
    // sin-op
  }

  const parts = location.pathname.split('/').filter(Boolean);
  // Si hay segmentos, usamos el primero ("/intranet/...") -> "/intranet/"
  // Si no hay, estamos en raíz -> "/"
  return parts.length ? `/${parts[0]}/` : '/';
}

/**
 * Permite overridear la API desde:
 *  - window.__API_BASE_URL__ (inyectable desde el servidor)
 *  - <meta name="api-base" content="/otra/api/">
 * En ausencia de overrides, usa <origin><APP_BASE_PATH>api/
 */
function resolveApiBaseUrl(appBasePath) {
  // 1) Override vía variable global
  if (typeof window !== 'undefined' && window.__API_BASE_URL__) {
    const v = String(window.__API_BASE_URL__);
    return v.endsWith('/') ? v : `${v}/`;
  }

  // 2) Override vía <meta>
  const meta = document.querySelector('meta[name="api-base"]');
  if (meta && meta.content) {
    const abs = new URL(meta.content, location.origin).toString();
    return abs.endsWith('/') ? abs : `${abs}/`;
  }

  // 3) Por defecto: app bajo /intranet/ -> API en /intranet/api/
  const base = `${location.origin}${ensureTrailingSlash(appBasePath)}api/`;
  return base;
}

/**
 * Detección de entorno sencilla y estable.
 */
function detectEnv() {
  const host = location.hostname;
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local');

  return isLocal ? 'development' : 'production';
}

/**
 * Flag debug (por query ?debug=1 o sessionStorage)
 */
function detectDebugFlag() {
  const params = new URLSearchParams(location.search);
  if (params.get('debug') === '1') return true;
  try {
    const ss = sessionStorage.getItem('__DEBUG__');
    if (ss === '1' || ss === 'true') return true;
  } catch (_) {
    // sin-op
  }
  return false;
}

/**
 * CDNs recomendados (2025): jsDelivr o esm.sh
 * Incluimos CSS de FullCalendar para evitar desajustes visuales.
 */
const CDN = Object.freeze({
  fullcalendar: {
    cssCore:
      'https://cdn.jsdelivr.net/npm/@fullcalendar/core@6.1.8/index.css',
    cssDayGrid:
      'https://cdn.jsdelivr.net/npm/@fullcalendar/daygrid@6.1.8/index.css',
    // ESM puros (si prefieres los globales, cambia a index.global.min.js)
    core:
      'https://cdn.jsdelivr.net/npm/@fullcalendar/core@6.1.8/index.js',
    daygrid:
      'https://cdn.jsdelivr.net/npm/@fullcalendar/daygrid@6.1.8/index.js',
    icalendar:
      'https://cdn.jsdelivr.net/npm/@fullcalendar/icalendar@6.1.8/index.js'
  },
  dexie:
    'https://cdn.jsdelivr.net/npm/dexie@4.2.0/dist/dexie.mjs'
});

/**
 * Construcción de la config inmutable
 */
const ENV = detectEnv();
const DEBUG = detectDebugFlag();
const HOSTNAME = location.hostname;
const ORIGIN = location.origin;
const APP_BASE_PATH = computeAppBasePath(); // p.ej. "/intranet/"

const API_BASE_URL = resolveApiBaseUrl(APP_BASE_PATH); // p.ej. "https://www.afsalineros.es/intranet/api/"

const CONFIG = Object.freeze({
  env: ENV,                  // "development" | "production"
  debug: DEBUG,              // boolean
  hostname: HOSTNAME,        // "www.afsalineros.es", "localhost", etc.
  origin: ORIGIN,            // "https://www.afsalineros.es"
  appBasePath: APP_BASE_PATH, // "/intranet/" o "/"
  apiBaseUrl: API_BASE_URL,   // "https://.../intranet/api/"
  cdn: CDN,
  // Espacio para features flags si los necesitas
  features: Object.freeze({
    calendarEnabled: true,
    offlineFirst: true
  })
});

/**
 * API de acceso (compat con tu código existente)
 * - getEnvironmentConfig() => devuelve CONFIG (copia superficial)
 * - export default CONFIG y export nombrados para comodidad
 */
export function getEnvironmentConfig() {
  // Devolvemos una copia superficial para evitar mutaciones accidentales
  return { ...CONFIG, cdn: { ...CONFIG.cdn, fullcalendar: { ...CONFIG.cdn.fullcalendar } }, features: { ...CONFIG.features } };
}

export const IS_DEV = ENV === 'development';
export { ENV, DEBUG, HOSTNAME, ORIGIN, APP_BASE_PATH, API_BASE_URL, CDN };

export default CONFIG;

/**
 * Logging informativo (alineado con tus logs previos)
 * Nota: las líneas exactas no coincidirán con tus números, pero el contenido sí.
 */
try {
  console.info('🌍 Entorno detectado:', CONFIG.env);
  console.info('🔗 Hostname:', CONFIG.hostname);
  console.info('📁 Base path:', CONFIG.appBasePath);
  console.info('🛰️  API base URL:', CONFIG.apiBaseUrl);

  // Avisos útiles
  if (CONFIG.env === 'production' && CONFIG.appBasePath !== '/') {
    // Ej.: estás en "/intranet/" → la API se forzará a "/intranet/api/"
    console.info('ℹ️ Modo producción bajo subcarpeta; API apuntando a:', CONFIG.apiBaseUrl);
  }
} catch (_) {
  // sin-op
}

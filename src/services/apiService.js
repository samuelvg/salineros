// ============================================
// Archivo: src/services/apiService.js
// Versión: 2025-09-01 (compatibilidad baseUrl())
// Descripción:
// - Autodetección de la base de la API según dónde esté desplegada la app.
// - Fallback: si /{base}/api/ da 404, prueba /api/ a raíz del dominio.
// - Errores descriptivos, timeout controlado y X-API-KEY opcional (sessionStorage).
// - Compatibilidad: APIService.baseUrl() y APIService.apiBaseUrl (getter).
// ============================================

'use strict';
import { appEvents } from '../core/EventSystem.js';

// Intento opcional de leer configuración desde AppConfig.js sin romper si no existe.
// Requiere que este archivo se cargue como módulo (type="module").
let CONFIG_API_BASE_URL = null;
let CONFIG_APP_BASE_PATH = null;

(async () => {
  try {
    const maybe = await import('../config/AppConfig.js');
    if (maybe && (maybe.API_BASE_URL || maybe.APP_BASE_PATH)) {
      CONFIG_API_BASE_URL = maybe.API_BASE_URL ?? null;
      CONFIG_APP_BASE_PATH = maybe.APP_BASE_PATH ?? null;
    }
  } catch (_) {
    // Silencio: no hay AppConfig o no exporta esas constantes.
  }
})();

/** Devuelve el primer segmento del path actual como "/intranet/" o "/" si no hay. */
function computeAppBasePath() {
  if (CONFIG_APP_BASE_PATH) return normalizePath(CONFIG_APP_BASE_PATH);

  const baseEl = document.querySelector('base[href]');
  if (baseEl) {
    const url = new URL(baseEl.getAttribute('href'), location.origin);
    return normalizePath(url.pathname);
  }
  const parts = location.pathname.split('/').filter(Boolean);
  return parts.length ? `/${parts[0]}/` : '/';
}

/** Asegura que el path termina con "/" y colapsa dobles barras. */
function normalizePath(p) {
  if (!p) return '/';
  p = p.replace(/\/+/g, '/');
  return p.endsWith('/') ? p : p + '/';
}

/** Une base con path sin romper el esquema "https://". */
function joinURL(base, path) {
  const p = String(path || '');
  // Si base es absoluta (http/https), usa URL() que respeta "://"
  if (/^https?:\/\//i.test(base)) {
    const b = base.endsWith('/') ? base : base + '/';
    return new URL(p.replace(/^\//, ''), b).toString();
  }
  // Base de ruta (p. ej. "/intranet/")
  const b = base.endsWith('/') ? base : base + '/';
  return b + p.replace(/^\//, '');
}

/** Candidatos de API a probar en este entorno. */
let _apiBaseCandidates = null;
function buildApiBaseCandidates() {
  if (_apiBaseCandidates) return _apiBaseCandidates.slice();

  const origin = location.origin;
  const appBase = computeAppBasePath();

  const candidates = [];

  // 0) Explícita desde AppConfig (si existe).
  if (CONFIG_API_BASE_URL) {
    const explicit = CONFIG_API_BASE_URL.endsWith('/')
      ? CONFIG_API_BASE_URL
      : CONFIG_API_BASE_URL + '/';
    candidates.push(explicit);
  } else {
  // 1) Mismo "subsitio" que la app (https://host/intranet/api/)
    const baseApi = new URL((appBase || '/') + 'api/', origin).toString();
    candidates.push(baseApi);
  // 2) Solo añadir /api/ raíz si la app está en raíz.
    if ((appBase || '/') === '/') {
      const rootApi = new URL('/api/', origin).toString();
      if (!candidates.includes(rootApi)) candidates.push(rootApi);
    }
  }

  _apiBaseCandidates = candidates;
  return candidates.slice();
}

/** Resuelve y memoriza la base realmente usada (tras el primer éxito). */
let _resolvedApiBase = CONFIG_API_BASE_URL ? (CONFIG_API_BASE_URL.endsWith('/') ? CONFIG_API_BASE_URL : CONFIG_API_BASE_URL + '/') : null;

/** Devuelve la mejor conjetura actual de base API (aunque aún no se haya verificado). */
function getResolvedApiBaseGuess() {
  return _resolvedApiBase || buildApiBaseCandidates()[0];
}

/** Lee API key de sessionStorage (opcional). */
function getApiKey() {
  try {
    return sessionStorage.getItem('X_API_KEY')
        || sessionStorage.getItem('X-API-KEY')
        || null;
  } catch {
    return null;
  }
}

/** Construye headers base para JSON; añade X-API-KEY si existe. */
function buildJsonHeaders() {
  const headers = {
    'Accept': 'application/json',
    'Content-Type': 'application/json'
  };
  const k = getApiKey();
  if (k) headers['X-API-KEY'] = k;
  return headers;
}

/** Construye headers para fetch genérico (no fija Content-Type si body es FormData). */
function buildHeaders(init) {
  const headers = new Headers(init && init.headers ? init.headers : undefined);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');

  const k = getApiKey();
  if (k && !headers.has('X-API-KEY')) headers.set('X-API-KEY', k);

  return headers;
}

/** Fetch con timeout (ms). */
async function _fetchWithTimeout(input, init = {}, timeout = 12000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    const resp = await fetch(input, { ...init, signal: controller.signal, credentials: 'include' });
    return resp;
  } finally {
    clearTimeout(id);
  }
}

/** Parsea respuesta en JSON si el content-type lo indica; si no, devuelve texto. */
async function parseResponseBody(res) {
  const ctype = res.headers.get('content-type') || '';
  if (ctype.includes('application/json')) {
    return res.json();
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Mensaje de error enriquecido. */
function buildHttpError(res, url, payloadPreview = null) {
  const base = `HTTP ${res.status} ${res.statusText || ''}`.trim();
  const hint404 = res.status === 404 ? ` (La ruta no existe: ${url})` : '';
  const payload = payloadPreview ? ` | payload: ${payloadPreview}` : '';
  return new Error(`${base}${hint404} | url: ${url}${payload}`);
}

/** Intenta la petición contra varias bases de API (idempotente para GET/404). */
async function tryFetchAcrossBases(relPath, init = {}, timeout = 12000, allowFallbackOn404 = true) {
  const candidates = buildApiBaseCandidates();

  let lastError = null;
  for (let i = 0; i < candidates.length; i++) {
    const base = candidates[i];
    const url = joinURL(base, relPath);

    try {
      const res = await _fetchWithTimeout(url, init, timeout);

      if (res.ok) {
        // Memoriza la base correcta en el primer éxito
        _resolvedApiBase = base;
        // expón para debugging externo
        APIService._resolvedApiBase = base;
        return { res, url };
      }

    
      // Fallback solo en 404 (si está permitido)
     if (res.status === 404 && allowFallbackOn404 && i < candidates.length - 1) {
       lastError = buildHttpError(res, url);
       continue;
     }
     // Para otros 4xx/5xx: no intentes otras bases; devuelve el error tal cual
     const payloadPreview = init && init.body && typeof init.body === 'string'
       ? init.body.slice(0, 200)
       : null;
     throw buildHttpError(res, url, payloadPreview);
    } catch (err) {
      lastError = err;
        // Solo continuar si parece error de red/abort; no si ya fue un HTTP 4xx
        const isNetworkish = err?.name === 'AbortError'
          || /Failed to fetch|NetworkError|TypeError/i.test(err?.message || '');
        if (isNetworkish && i < candidates.length - 1) continue;
        throw err;
    }
  }

  // Si llega aquí, no hubo éxito en ningún candidato
  if (lastError) throw lastError;
  throw new Error('No se pudo contactar con la API (sin candidatos válidos).');
}

/** Maneja respuesta al estilo anterior (para compatibilidad con llamadas existentes). */
async function handleResponse(res, url) {
  if (!res.ok) throw buildHttpError(res, url);
  return parseResponseBody(res);
}

/** Construye querystring desde objeto. */
function toQuery(params = {}) {
  const usp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    usp.set(k, String(v));
  });
  const qs = usp.toString();
  return qs ? `?${qs}` : '';
}

// ===============================
// Endpoints SONGS
// ===============================

const SONGS_BASE = 'songs/';

export const APIService = {
  /** GET /songs/index.php */
  async getAll(params = {}) {
    const rel = SONGS_BASE + 'index.php' + toQuery(params);
    const headers = buildHeaders();
    const { res, url } = await tryFetchAcrossBases(rel, { method: 'GET', headers });
    const payload = await handleResponse(res, url);
    // Para listados dejamos el payload tal cual (array u objeto paginado)
    try { appEvents.emit?.('songs:loaded', { payload }); } catch {}
    return payload;
  },

  /** GET /songs/read.php?id=:id (fallback a index.php?id=:id si no existe) */
  async getById(id) {
    if (!id && id !== 0) throw new Error('getById requiere un id');
    const headers = buildHeaders();
    // Primer intento: read.php
    try {
      const rel1 = SONGS_BASE + 'read.php' + toQuery({ id });
      const { res, url } = await tryFetchAcrossBases(rel1, { method: 'GET', headers });
      const payload = await handleResponse(res, url);
      const song = (payload && (payload.data || payload.song)) || payload;
      try { appEvents.emit?.('song:updated', { id: song?.id, song }); } catch {}
      return song;
    } catch (e1) {
      // Fallback: index.php?id=:id
      const rel2 = SONGS_BASE + 'index.php' + toQuery({ id });
      const { res, url } = await tryFetchAcrossBases(rel2, { method: 'GET', headers });
      const payload = await handleResponse(res, url);
      const song = (payload && (payload.data || payload.song)) || payload;
      try { appEvents.emit?.('song:updated', { id: song?.id, song }); } catch {}
      return song;
    }
  },
  
    /** POST /songs/create.php (JSON) */
  async create(data) {
    if (!data || typeof data !== 'object') throw new Error('create requiere un objeto de datos');
    const rel = SONGS_BASE + 'create.php';
    const headers = buildJsonHeaders();
    const body = JSON.stringify(data);
    const { res, url } = await tryFetchAcrossBases(rel, { method: 'POST', headers, body }, 15000, true);
    const payload = await handleResponse(res, url);
    const song = (payload && (payload.song || payload.data)) || payload;
    try { appEvents.emit?.('song:created', { id: song?.id, song }); } catch {}
    return song;
  },

  /** POST /songs/update.php?id=:id (JSON)
   *  Nota: Si tu backend usa PUT, cámbialo aquí a method:'PUT' y ajusta CORS.
   */
  async update(idOrPatch, maybePatch) {
    // Permitir dos firmas:
    // 1) update(id, patch)
    // 2) update(patchConId)
    let id, patch;
    if (typeof idOrPatch === 'object' && idOrPatch !== null && !maybePatch) {
      patch = idOrPatch;
      id = patch.id;
      } else {
      id = idOrPatch;
      patch = maybePatch;
    }
    if (id === undefined || id === null) throw new Error('update requiere un id');
    if (!patch || typeof patch !== 'object') throw new Error('update requiere un objeto patch');

    const rel = SONGS_BASE + 'update.php' + toQuery({ id });
    const headers = buildJsonHeaders();
    const body = JSON.stringify(patch);
    const { res, url } = await tryFetchAcrossBases(rel, { method: 'POST', headers, body }, 15000, true);
    const payload = await handleResponse(res, url);
    const song = (payload && (payload.song || payload.data)) || payload;
    try { appEvents.emit?.('song:updated', { id: song?.id ?? id, song }); } catch {}
    return song;
  },

  /** POST /songs/delete.php?id=:id
   *  (Si tu backend prefiere DELETE, ajusta aquí y en CORS)
   */
  async remove(id) {
    if (!id && id !== 0) throw new Error('remove requiere un id');

    const rel = SONGS_BASE + 'delete.php';
    const headers = buildHeaders({ headers: { 'Content-Type': 'application/json' } });
    const body = JSON.stringify({ id });
    const { res, url } = await tryFetchAcrossBases(
      rel,
      { method: 'POST', headers, body },
      12000,
      true
    );
    return handleResponse(res, url);
  },

  /** GET /songs/search.php?q=:term */
  async search(term) {
    const rel = SONGS_BASE + 'search.php' + toQuery({ q: term || '' });
    const headers = buildHeaders();
    const { res, url } = await tryFetchAcrossBases(rel, { method: 'GET', headers });
    return handleResponse(res, url);
  },

    /** GET /songs/updates.php?since=:iso
   *  Devuelve { creadas:[], modificadas:[], eliminadas:[], lastSince }
   *  Soporta backends que retornen un array plano o un objeto con claves.
   */
  async fetchUpdates(sinceISO) {
    const since = (sinceISO && String(sinceISO).trim() !== '') ? sinceISO : '1970-01-01T00:00:00Z';
    const rel = SONGS_BASE + 'updates.php' + toQuery({ since });
    const headers = buildHeaders();
    const { res, url } = await tryFetchAcrossBases(rel, { method: 'GET', headers }, 12000);
    const data = await handleResponse(res, url);

    // Normaliza posibles formatos de respuesta
    let rows = [];
    let lastSince = null;
    let creadas = [];
    let modificadas = [];
    let eliminadas = [];

    if (Array.isArray(data)) {
      // Backend devuelve lista plana de canciones cambiadas
      rows = data;
    } else if (data && typeof data === 'object') {
      // Backend devuelve objeto
      if (Array.isArray(data.rows)) rows = data.rows;
      if (Array.isArray(data.data)) rows = data.data; // variante común
      if (Array.isArray(data.creadas)) creadas = data.creadas;
      if (Array.isArray(data.modificadas)) modificadas = data.modificadas;
      if (Array.isArray(data.eliminadas)) eliminadas = data.eliminadas;
      if (Array.isArray(data.deleted)) eliminadas = data.deleted;

      lastSince = data.lastSince || data.last_sync || data.last_since || null;
    }

    // Si el backend no separa por tipo, considera todo como "modificadas"
    if (!creadas.length && !modificadas.length && rows.length) {
      modificadas = rows;
    }

    // lastSince por defecto: máximo updated_at de las filas o el since solicitado
    if (!lastSince) {
      const maxTs = rows
        .map(r => r && r.updated_at ? Date.parse(r.updated_at) : NaN)
        .filter(n => Number.isFinite(n))
        .sort((a,b) => b - a)[0];
      lastSince = Number.isFinite(maxTs) ? new Date(maxTs).toISOString() : since;
    }

    return { creadas, modificadas, eliminadas, lastSince };
  },


  // ===============================
  // Utilidades / compatibilidad
  // ===============================

  /** Expuesto por compatibilidad con código existente. */
  handleResponse,

  /** Expuesto por compatibilidad (p.ej., tests o otros servicios). */
  _fetchWithTimeout,

  /** (Compat) Devuelve la URL base efectiva (o la mejor conjetura si aún no hay éxito previo). */
  baseUrl() {
    return getResolvedApiBaseGuess();
  }
};

// Propiedad de solo lectura que refleja la base actual (o la conjetura).
Object.defineProperty(APIService, 'apiBaseUrl', {
  get() {
    return getResolvedApiBaseGuess();
  }
});

// Exponer la base resuelta para debugging si alguien la consulta directamente
APIService._resolvedApiBase = _resolvedApiBase;

// Export por defecto además del nombrado (por si en tu proyecto hay imports distintos).
export default APIService;

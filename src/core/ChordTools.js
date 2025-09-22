// src/core/ChordTools.js
// Transposición y conversión ES/EN para acordes en [corchetes], con soporte de bajo (slash)

const EN_NOTES  = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const EN_FLATS  = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];

const ES_NOTES  = ['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
const ES_FLATS  = ['Do','Reb','Re','Mib','Mi','Fa','Solb','Sol','Lab','La','Sib','Si'];

// --- Utils de normalización ---

function normalizeToken(s) {
  if (!s) return s;
  return s.replace(/♯/g, '#').replace(/♭/g, 'b');
}

function ucfirst(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// Detecta si una raíz está en ES (Do, Re, Mi, Fa, Sol, La, Si [+ #/b])
function isRootES(root) {
  const r = ucfirst(root);
  return /^(Do|Re|Mi|Fa|Sol|La|Si)(#|b)?$/.test(r);
}

// Detecta si una raíz está en EN (A-G [+ #/b])
function isRootEN(root) {
  return /^[A-G](#|b)?$/.test(root);
}

function noteIndexEN(root) {
  // root asumida en EN (C, Db, F#, etc.)
  const r = root;
  let i = EN_NOTES.indexOf(r);
  if (i >= 0) return i;
  i = EN_FLATS.indexOf(r);
  return i >= 0 ? i : -1;
}

function enFromIndex(i, preferFlat=false) {
  return preferFlat ? EN_FLATS[i] : EN_NOTES[i];
}

// ES -> índice (vía EN)
function indexFromES(rootES) {
  const R = ucfirst(rootES);
  let i = ES_NOTES.indexOf(R);
  if (i >= 0) return { index: i, preferFlat: false };
  i = ES_FLATS.indexOf(R);
  if (i >= 0) return { index: i, preferFlat: true };
  return { index: -1, preferFlat: false };
}

// EN -> ES (respetando preferencia bemoles)
function toESfromIndex(i, preferFlat=false) {
  return preferFlat ? ES_FLATS[i] : ES_NOTES[i];
}

// EN -> ES (rápido)
function toES(rootEN) {
  const i = noteIndexEN(rootEN);
  if (i < 0) return rootEN;
  const preferFlat = /b/.test(rootEN);
  return toESfromIndex(i, preferFlat);
}

// ES -> EN
function toENfromES(rootES) {
  const { index, preferFlat } = indexFromES(rootES);
  if (index < 0) return rootES;
  return enFromIndex(index, preferFlat);
}

// --- Parser de acordes dentro de corchetes ---

/**
 * Devuelve:
 * {
 *   raw: 'C#m7/G#',
 *   root: 'C#',        // EN o ES (tal cual venía)
 *   qual: 'm7',        // resto (maj7, sus4, add9, etc.)
 *   bass: 'G#' | null, // bajo si hay slash (EN o ES tal cual venía)
 *   lang: 'EN'|'ES'    // idioma detectado por la raíz
 * }
 */
function tokenizeBracketChord(str) {
  // Limpia espacios internos
  const s = normalizeToken(str.trim());

  // Intenta patrón con bajo: <root><qual>/<bass>
  // Soporta raíces ES largas (Sol, Mib...) o EN cortas (C, F#...)
  const rootES = '(Do|Re|Mi|Fa|Sol|La|Si)(?:#|b)?';
  const rootEN = '[A-G](?:#|b)?';
  const rootAny = `(?:${rootES}|${rootEN})`;

  const reSlash = new RegExp(`^(${rootAny})([^/]*)\\/(${rootAny})$`, 'i');
  const mSlash = s.match(reSlash);
  if (mSlash) {
    const root = ucfirst(mSlash[1]);
    const qual = mSlash[2] || '';
    const bass = ucfirst(mSlash[3]);
    const lang = isRootES(root) ? 'ES' : (isRootEN(root) ? 'EN' : null);
    return { raw: s, root, qual, bass, lang };
  }

  // Sin bajo: <root><qual>
  const reNoSlash = new RegExp(`^(${rootAny})(.*)$`, 'i');
  const m = s.match(reNoSlash);
  if (m) {
    const root = ucfirst(m[1]);
    const qual = m[2] || '';
    const lang = isRootES(root) ? 'ES' : (isRootEN(root) ? 'EN' : null);
    return { raw: s, root, qual, bass: null, lang };
  }

  return null;
}

// --- Transposición base sobre índices EN ---

function transposeIndex(idx, steps) {
  const s = ((steps % 12) + 12) % 12;
  return (idx + s) % 12;
}

function transposeRoot(root, steps) {
  // Acepta ES o EN y devuelve misma notación que la entrada
  if (isRootEN(root)) {
    const i = noteIndexEN(root);
    if (i < 0) return root;
    const preferFlat = /b/.test(root);
    const t = transposeIndex(i, steps);
    return enFromIndex(t, preferFlat);
  } else if (isRootES(root)) {
    const { index, preferFlat } = indexFromES(root);
    if (index < 0) return root;
    const t = transposeIndex(index, steps);
    return toESfromIndex(t, preferFlat);
  }
  return root;
}

// --- API pública ---

/**
 * Transpone acordes dentro de [corchetes].
 * Acepta raíces en ES o EN y mantiene el idioma original de cada acorde.
 * También transpone el bajo si existe (slash chord).
 */
export function transposeText(text, steps) {
  return text.replace(/\[([^\]]+)\]/g, (full, inside) => {
    const tok = tokenizeBracketChord(inside);
    if (!tok) return full;

    const rootT = transposeRoot(tok.root, steps);
    const bassT = tok.bass ? transposeRoot(tok.bass, steps) : null;

    return bassT
      ? `[${rootT}${tok.qual}/${bassT}]`
      : `[${rootT}${tok.qual}]`;
  });
}

/**
 * Convierte notación ES <-> EN dentro de [corchetes].
 * target = 'EN' | 'ES'
 * - No altera la cualidad (maj7, sus4...) ni paréntesis.
 * - Si hay bajo, también se convierte.
 * - Mantiene preferencia #/b coherente con el objetivo (por simplicidad:
 *   EN usa # por defecto salvo que el original tuviera b; ES igual).
 */
export function convertNotation(text, target='EN') {
  return text.replace(/\[([^\]]+)\]/g, (full, inside) => {
    const tok = tokenizeBracketChord(inside);
    if (!tok) return full;

    if (target === 'EN') {
      const rootEN = isRootEN(tok.root) ? tok.root : toENfromES(tok.root);
      const bassEN = tok.bass ? (isRootEN(tok.bass) ? tok.bass : toENfromES(tok.bass)) : null;
      return bassEN
        ? `[${rootEN}${tok.qual}/${bassEN}]`
        : `[${rootEN}${tok.qual}]`;
    } else {
      // target === 'ES'
      const rootES = isRootES(tok.root) ? tok.root : toES(tok.root);
      const bassES = tok.bass ? (isRootES(tok.bass) ? tok.bass : toES(tok.bass)) : null;
      return bassES
        ? `[${rootES}${tok.qual}/${bassES}]`
        : `[${rootES}${tok.qual}]`;
    }
  });
}

// --- (Opcional) helpers por si te vienen bien en otros módulos ---

export function detectChordLang(chordInBrackets) {
  const tok = tokenizeBracketChord(chordInBrackets.replace(/^\[|\]$/g, ''));
  return tok?.lang || null;
}

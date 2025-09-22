// ============================================
// Archivo: /src/ui/chordParser.js
// Parser de acordes -> HTML con 2 líneas (acordes + letra)
// - Soporta notación EN (C, D, Em, F#...) y ES (Do, Re, Mim, Fa#...)
// - Alinea usando fuente monoespaciada en ambas líneas
// - Respeta saltos en blanco y comentarios (líneas que empiezan por "#")
// - Evita reconvertir acordes que ya están en ES
// - Soporta slash chords (C/E, Re/Fa#)
// - Normaliza ♯/♭ a #/b
// - Evita solapado de acordes contiguos (p. ej., [G] [F] → "Sol Fa")
// ============================================

export function procesarCancion(text, opts = {}) {
  const notation = (opts.notation === 'ES') ? 'ES' : 'EN';
  const lines = (text || '').split(/\r?\n/);

  const htmlParts = [];
  for (const rawLine of lines) {
    if (rawLine.trim() === '') {
      htmlParts.push('<div class="linea vacia"><br/></div>');
      continue;
    }
    if (/^\s*#/.test(rawLine)) {
      htmlParts.push(
        `<div class="linea comentario">` +
          `<div class="linea-lyrics monospace lyric-text">` +
            escapeHTML(rawLine) +
          `</div>` +
        `</div>`
      );
      continue;
    }

    const parsed = parseChordedLine(rawLine, notation);
    const chordRow = collapseToHTML(parsed.chordRow);
    const lyricRow = escapeHTML(parsed.lyricRow);

    htmlParts.push(
      `<div class="linea">` +
        `<div class="linea-acordes monospace chord-text"><code>${chordRow}</code></div>` +
        `<div class="linea-lyrics monospace lyric-text">${lyricRow}</div>` +
      `</div>`
    );
  }
  return `<div class="chord-lyrics-block">${htmlParts.join('')}</div>`;
}

function parseChordedLine(line, notation) {
  const chordBuf = [];
  const lyricOut = [];
  let col = 0;                 // columna “de la letra”
  let i = 0;
  let occupiedUntil = -1;      // última columna ocupada por acordes pintados (inclusive)

  while (i < line.length) {
    const ch = line[i];

    if (ch === '[') {
      const close = line.indexOf(']', i + 1);
      if (close === -1) {
        // Corchete sin cierre: trátalo como letra literal
        lyricOut.push(ch);
        ensureLen(chordBuf, col);
        col++;
        i++;
        continue;
      }
      const rawChord = line.slice(i + 1, close).trim();
      const chord = normalizeChord(rawChord, notation);

      // Columna objetivo según la letra actual
      let startCol = col;

      // Evitar solapado: si el inicio cae dentro o pegado al anterior acorde,
      // empuja el inicio hasta occupiedUntil + 1 (deja al menos un espacio).
      if (startCol <= occupiedUntil) {
        startCol = occupiedUntil + 1;
      }

      paintChord(chordBuf, startCol, chord);

      // Actualiza el “techo” ocupado por acordes
      occupiedUntil = Math.max(occupiedUntil, startCol + chord.length - 1);

      // Avanza el cursor de parseo tras el acorde, pero OJO: no avanzamos `col`
      // aquí, porque `col` representa la columna de la letra, no de los acordes.
      i = close + 1;
      continue;
    }

    // Caracter de letra: lo añadimos y avanzamos la columna de letra
    lyricOut.push(ch);
    ensureLen(chordBuf, col);
    col++;
    i++;
  }

  ensureLen(chordBuf, col);
  return { chordRow: chordBuf, lyricRow: lyricOut.join('') };
}

// --- Pintado monoespaciado ---

function ensureLen(buf, len) {
  while (buf.length < len) buf.push(' ');
}

function paintChord(buf, col, chord) {
  ensureLen(buf, col);
  for (let k = 0; k < chord.length; k++) buf[col + k] = chord[k];
}

function collapseToHTML(buf) {
  const txt = buf.join('').replace(/ +$/, '');
  return escapeHTML(txt).replace(/ /g, '&nbsp;');
}

// --- Normalización y mapeo de acordes ---

/**
 * Normaliza un acorde dentro de corchetes según la notación de salida:
 * - notation === 'EN': deja el acorde como venga (solo limpia espacios y ♯/♭)
 * - notation === 'ES': convierte EN→ES solo si NO está ya en ES
 * - Soporta slash chords (root[/bass])
 */
function normalizeChord(raw, notation) {
  // Quita espacios internos y normaliza símbolos de alteración
  const chord = String(raw)
    .replace(/\s+/g, '')
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b');

  if (notation === 'EN') {
    // No convertimos aquí a EN; este parser solo formatea
    return chord;
  }

  // notation === 'ES' → convertir EN→ES SOLO si no está ya en ES
  const parts = chord.split('/');
  const main = parts[0];
  const bass = parts[1] || null;

  const mainES = toESIfNeeded(main);
  const bassES = bass ? toESIfNeeded(bass) : null;

  return bassES ? `${mainES}/${bassES}` : mainES;
}

/**
 * Devuelve true si el token de acorde ya está en notación ES
 * (Do, Re, Mi, Fa, Sol, La, Si con un posible #/b y cualquier cola).
 */
function isTokenES(tok) {
  return /^(Do|Re|Mi|Fa|Sol|La|Si)(#|b)?/i.test(tok);
}

/**
 * Convierte un token EN→ES SOLO si no está ya en ES.
 * Respeta la cola del acorde (m, maj7, sus4, dim, etc.) sin tocarla.
 */
function toESIfNeeded(tok) {
  if (isTokenES(tok)) return capRootES(tok);

  // EN: raíz A-G, opcional alteración, y el resto tal cual
  const mEN = tok.match(/^([A-G])([#b]?)(.*)$/);
  if (!mEN) return tok; // no parece acorde; lo dejamos
  const [, rootEN, acc = '', tail = ''] = mEN;

  return mapRootENtoES(rootEN) + acc + tail;
}

/**
 * Asegura capitalización estándar de la raíz ES (Do, Re, Mi, Fa, Sol, La, Si)
 * y conserva el resto del token (alteraciones, extensiones, etc.).
 */
function capRootES(tok) {
  const m = tok.match(/^(Do|Re|Mi|Fa|Sol|La|Si)(#|b)?(.*)$/i);
  if (!m) return tok;
  const root = (m[1] || '').toLowerCase();
  const acc = m[2] || '';
  const tail = m[3] || '';
  const cap =
    root === 'do'  ? 'Do'  :
    root === 're'  ? 'Re'  :
    root === 'mi'  ? 'Mi'  :
    root === 'fa'  ? 'Fa'  :
    root === 'sol' ? 'Sol' :
    root === 'la'  ? 'La'  : 'Si';
  return cap + acc + tail;
}

/**
 * Mapea raíz EN→ES (solo la raíz, sin alteraciones ni cola)
 */
function mapRootENtoES(r) {
  switch (r) {
    case 'A': return 'La';
    case 'B': return 'Si';
    case 'C': return 'Do';
    case 'D': return 'Re';
    case 'E': return 'Mi';
    case 'F': return 'Fa';
    case 'G': return 'Sol';
    default:  return r;
  }
}

// Mantén este stub si en el futuro decides transformar sufijos (M/m/maj/min/Mim, etc.)
function mapMinorTail(tail) { return tail; }

// --- Utilidad HTML ---

function escapeHTML(str) {
  return String(str).replace(/[&<>"']/g, m => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]
  ));
}

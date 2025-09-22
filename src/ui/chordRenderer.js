// ============================================
// src/ui/chordRenderer.js
// Render de diagramas de acordes (Raphael + ChordBox) con etiqueta EN/ES
// ============================================

/**
 * Devuelve la definición de un acorde desde la librería global `acordesDefinidos`
 * @param {string} acordeEN - Nombre EN, por ejemplo "C#m7"
 * @returns {object|null}
 */
export function obtenerPosicionesAcorde(acordeEN) {
  try {
    return (typeof acordesDefinidos !== 'undefined' && acordesDefinidos[acordeEN]) ? acordesDefinidos[acordeEN] : null;
  } catch { return null; }
}

// ---- Conversión raíces ES<->EN ----
function esToEnRoot(root) {
  switch (root) {
    case 'Do': return 'C';
    case 'Do#': case 'Reb': return 'C#';
    case 'Re': return 'D';
    case 'Re#': case 'Mib': return 'D#';
    case 'Mi': return 'E';
    case 'Fa': return 'F';
    case 'Fa#': case 'Solb': return 'F#';
    case 'Sol': return 'G';
    case 'Sol#': case 'Lab': return 'G#';
    case 'La': return 'A';
    case 'La#': case 'Sib': return 'A#';
    case 'Si': return 'B';
    default: return root;
  }
}
function enToEsRoot(root) {
  switch (root) {
    case 'C': return 'Do';
    case 'C#': case 'Db': return 'Do#';
    case 'D': return 'Re';
    case 'D#': case 'Eb': return 'Re#';
    case 'E': return 'Mi';
    case 'F': return 'Fa';
    case 'F#': case 'Gb': return 'Fa#';
    case 'G': return 'Sol';
    case 'G#': case 'Ab': return 'Sol#';
    case 'A': return 'La';
    case 'A#': case 'Bb': return 'La#';
    case 'B': return 'Si';
    default: return root;
  }
}

/**
 * Normaliza un acorde cualquiera (ES o EN) a notación EN (para buscar digitaciones)
 * Mantiene sufijos (m, 7, maj7, dim, aug, m7…) tal cual.
 * @param {string} name
 */
function normalizeChordToEN(name) {
  if (!name) return '';
  // Ejemplos entrada ES: "Do", "Re#m7", "Mib7"
  // Capturamos raíz + alteración + resto
  const m = String(name).trim().match(/^([A-G]|Do|Re|Mi|Fa|Sol|La|Si)([#b]?)(.*)$/i);
  if (!m) return String(name).trim();
  let root = m[1];
  const alt = m[2] || '';
  const rest = m[3] || '';
  // Normaliza capitalización
  root = root.charAt(0).toUpperCase() + root.slice(1).toLowerCase();
  // ES->EN
  const rootES = (root === root.toUpperCase() ? root : root.charAt(0).toUpperCase()+root.slice(1));
  const en = esToEnRoot(rootES) || root;
  // Alteraciones: en ES puede venir 'b' en "Lab" ya mapeado arriba; aquí conservamos alt literal
  return (en + alt + rest).replace(/♭/g,'b').replace(/♯/g,'#');
}

/**
 * Dibuja los acordes únicos encontrados en `textoAcordes` dentro de `contenedor`.
 * Usa notación ES/EN solo para la **etiqueta** (el dibujo siempre usa EN).
 * @param {string} textoAcordes - p. ej. "… [C] … [G#m7] …"
 * @param {HTMLElement} contenedor
 * @param {Object} options
 * @param {'ES'|'EN'} [options.notation='EN']
 * @param {string} [options.instrument='guitarra'] - reservado para futuro (timple, etc.)
 */
export function mostrarAcordesUtilizados(textoAcordes, contenedor, options = {}) {
  if (!contenedor) return;
  contenedor.innerHTML = '';
  const notation = (options.notation || 'EN').toUpperCase();

  if (!textoAcordes || !String(textoAcordes).trim()) return;

  // Extrae acordes tipo [A-G](#|b)?(maj7|dim|aug|m7|m|7)?
  const acordeRegex = /\[([A-G](#|b)?(maj7|dim|aug|m7|m|7)?)\]/g;
  const encontrados = new Set();
  let match;
  while ((match = acordeRegex.exec(textoAcordes))) {
    encontrados.add(match[1]);
  }
  if (encontrados.size === 0) return;

  // Wrapper
  const wrapper = document.createElement('div');
  wrapper.className = 'contenedor-acordes';

  const titulo = document.createElement('h3');
  titulo.textContent = 'Acordes usados:';
  wrapper.appendChild(titulo);

  const grid = document.createElement('div');
  grid.className = 'acordes-grid';
  wrapper.appendChild(grid);

  const isMobile = (window.innerWidth || 0) <= 640;
  const svgWidth = isMobile ? 60 : 80;
  const svgHeight = isMobile ? 78 : 105;

  encontrados.forEach((acordeCrudo) => {
    const acordeEN = normalizeChordToEN(acordeCrudo);

    const pos = obtenerPosicionesAcorde(acordeEN);
    if (!pos) {
      // Si no hay digitación, mostrar etiqueta simple
      const missing = document.createElement('div');
      missing.className = 'diagrama-acorde missing';
      const lbl = document.createElement('div');
      lbl.className = 'nombre-acorde';
      const labelName = (notation === 'ES')
        ? acordeEN.replace(/^([A-G][#b]?)/, (_,$1)=> enToEsRoot($1))
        : acordeEN;
      lbl.textContent = labelName + ' (—)';
      missing.appendChild(lbl);
      grid.appendChild(missing);
      return;
    }

    const diagrama = document.createElement('div');
    diagrama.className = 'diagrama-acorde';

    // Render con Raphael + ChordBox
    const paper = Raphael(diagrama, svgWidth, svgHeight);
    try {
      if (typeof paper.setViewBox === 'function') {
        paper.setViewBox(0, 0, svgWidth, svgHeight, true);
      } else if (paper.canvas && !paper.canvas.getAttribute('viewBox')) {
        paper.canvas.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
        paper.canvas.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        paper.canvas.style.width = '100%';
        paper.canvas.style.height = 'auto';
        paper.canvas.style.overflow = 'visible';
      }
    } catch {}

    const chord = new ChordBox(paper, 0, 5, svgWidth * 0.82, svgHeight * 0.84);
    chord.setChord(pos.chord, pos.position, pos.bars);
    chord.draw();

    const label = document.createElement('div');
    label.className = 'nombre-acorde';
    const labelName = (notation === 'ES')
      ? acordeEN.replace(/^([A-G][#b]?)/, (_,$1)=> enToEsRoot($1))
      : acordeEN;
    label.textContent = labelName;
    label.title = acordeEN;

    diagrama.appendChild(label);
    grid.appendChild(diagrama);
  });

  contenedor.appendChild(wrapper);
}

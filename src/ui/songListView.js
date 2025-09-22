// ============================================
// Archivo: /src/ui/songListView.js
// ============================================

/**
 * Vista de listado de canciones como botones.
 * Ahora detecta cada campo como string:
 * - letra     (string)
 * - acordes   (string)
 * - melodia   (string)
 * - audios    (string; se mostrará tal cual o se procesará luego)
 * - tags      (array de etiquetas)
 */
export const SongListView = {
  bindSelect(callback) {
    this.onSelect = callback;
  },

  render(canciones) {
    // Filtra canciones vacías (sin título y sin contenido)
    canciones = (canciones || []).filter(c => {
      const t = (c.titulo||'').trim();
      const l = (c.letra||'').trim();
      const a = (c.acordes||'').trim();
      const m = (c.melodia||'').trim();
      const au = (c.audios??'').toString().trim();
      return !!(t || l || a || m || au);
    });

    const cont = document.getElementById('app');
    cont.innerHTML = '';

    const lista = document.createElement('div');
    lista.className = 'song-list';

    canciones.forEach(c => {
      const btn = document.createElement('button');
      btn.className = 'song-btn';
      btn.dataset.id = c.id;

      // Tipos disponibles basados en strings
      const tipos = [];
      if (c.letra && c.letra.trim())   tipos.push('Letra');
      if (c.acordes && c.acordes.trim()) tipos.push('Acordes');
      if (c.melodia && c.melodia.trim()) tipos.push('Melodía');
      if (c.audios && c.audios.trim())   tipos.push('Audios');

      // Etiquetas
      const tags = Array.isArray(c.tags) ? c.tags : [];

      btn.innerHTML = `
  

<div class="icon-row">
  <div class="icon-slot ${c.letra && c.letra.trim() ? '' : 'oculto'}" title="Letra">
    <span class="icon" aria-hidden="true">📝</span>
    <span class="label">Letra</span>
  </div>
  <div class="icon-slot ${c.acordes && c.acordes.trim() ? '' : 'oculto'}" title="Acordes">
    <span class="icon" aria-hidden="true">🎸</span>
    <span class="label">Acordes</span>
  </div>
  <div class="icon-slot ${c.melodia && c.melodia.trim() ? '' : 'oculto'}" title="Melodía">
    <span class="icon" aria-hidden="true">🎶</span>
    <span class="label">Melodía</span>
  </div>
  <div class="icon-slot ${c.audios && c.audios.trim() ? '' : 'oculto'}" title="Audios">
    <span class="icon" aria-hidden="true">🔊</span>
    <span class="label">Audios</span>
  </div>
</div>

  <div class="song-tags">
    ${tags.length
      ? tags.map(t => `<span class="tag-pill">${t}</span>`).join(' ')
      : '<span class="no-tags">— Sin etiquetas —</span>'
    }
  </div>
`;
// Insertar título seguro (evita XSS)
const safeTitle = document.createElement('span');
safeTitle.className = 'song-title';
safeTitle.textContent = c.titulo || '';
btn.insertBefore(safeTitle, btn.firstChild);

      lista.appendChild(btn);
    });

    cont.appendChild(lista);

    // Click handler
    lista.querySelectorAll('.song-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (this.onSelect) this.onSelect(btn.dataset.id);
      });
    });
  }
};

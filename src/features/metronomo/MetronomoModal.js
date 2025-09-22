// features/metronomo/MetronomoModal.js
import { appEvents } from '../../core/EventSystem.js';
import { trapFocus } from '../../utils/focusTrap.js';

export function openMetronomoModal(){
  const overlay = document.createElement('div');
  overlay.className = 'modal show modal-fullscreen';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label','Metrónomo');

  const content = document.createElement('div');
  content.className = 'modal-content';
  content.style.width = '100%';
  content.style.height = '100%';
  content.style.display = 'flex';
  content.style.flexDirection = 'column';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.setAttribute('aria-label','Cerrar metrónomo');
  closeBtn.innerHTML = '&times;';

  function close(){
    try { window.METRONOMO?.detener?.(); } catch {}
    document.removeEventListener('keydown', onKey);
    releaseFocus();
    overlay.remove();
    try { appEvents.emit?.('modal:closed', { modal: 'metronomo' }) } catch {}
  }
  function onKey(e){ if (e.key === 'Escape') close(); }

  overlay.addEventListener('click', (e)=>{ if (e.target === overlay) close(); });
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  // CSS del metrónomo
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'src/features/metronomo/metronomo.css';
  document.head.appendChild(link);

  const wrap = document.createElement('div');
  content.appendChild(closeBtn);
  content.appendChild(wrap);
  overlay.appendChild(content);
  const releaseFocus = trapFocus(overlay);
  document.body.appendChild(overlay);

  try { appEvents.emit?.('modal:opened', { modal: 'metronomo' }); } catch {}

  // Cargar HTML y, después, el JS
  fetch('src/features/metronomo/metronomo.html?v=' + Date.now(), { credentials: 'same-origin' })
    .then(r => r.text())
    .then(html => {
      wrap.innerHTML = html;
      const s = document.createElement('script');
      s.src = 'src/features/metronomo/metronomo.feature.js?v=' + Date.now(); // cache-busting
      s.defer = true;
      content.appendChild(s);
    })
    .catch(err => {
      wrap.innerHTML = '<div class="error" style="margin:12px">No se pudo cargar el metrónomo.</div>';
      console.error('MetronomoModal: error cargando metronomo.html', err);
    });
}

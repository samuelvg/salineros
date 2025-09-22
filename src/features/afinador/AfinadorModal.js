// features/afinador/AfinadorModal.js
import { appEvents } from '../../core/EventSystem.js';
import { trapFocus } from '../../utils/focusTrap.js';

export async function openAfinadorModal(){
  // Crear contenedor modal (usa estilos de css/modals.css)
  const overlay = document.createElement('div');
  overlay.className = 'modal show modal-fullscreen';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label','Afinador');

  const content = document.createElement('div');
  content.className = 'modal-content';
  content.style.width = '100%';
  content.style.height = '100%';
  content.style.display = 'flex';
  content.style.flexDirection = 'column';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.setAttribute('aria-label','Cerrar afinador');
  closeBtn.innerHTML = '&times;';

  function close(){
    try { window.AFINADOR?.stop?.(); } catch(e){}
    document.removeEventListener('keydown', onKey);
    releaseFocus();
    overlay.remove();
    try { appEvents.emit?.('modal:closed', { modal: 'afinador' }) } catch(e){}
  }
  function onKey(e){ if (e.key === 'Escape') close(); }

  overlay.addEventListener('click', (e)=>{ if (e.target === overlay) close(); });
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKey);

  // Inyectar CSS
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'src/features/afinador/afinador.css';
  document.head.appendChild(link);

  // Cargar HTML desde afinador.html
  const wrap = document.createElement('div');
  try {
    const html = await fetch('src/features/afinador/afinador.html').then(r=>r.text());
    wrap.innerHTML = html;
  } catch(e){
    wrap.innerHTML = '<p style="color:red">Error cargando afinador.html</p>';
    console.error(e);
  }

  content.appendChild(closeBtn);
  content.appendChild(wrap);
  overlay.appendChild(content);
  const releaseFocus = trapFocus(overlay);
  document.body.appendChild(overlay);

  try { appEvents.emit?.('modal:opened', { modal: 'afinador' }); } catch{}

  // Cargar JS del afinador después de inyectar su DOM
  const s = document.createElement('script');
  s.src = 'src/features/afinador/afinador.feature.js';
  s.defer = true;
  s.onload = () => {
    // Auto-arranque del micro simulando click en micToggle
    const btn = overlay.querySelector('#micToggle');
    if (btn) { try { btn.click(); } catch(e){} }
  };
  content.appendChild(s);
  // Limpieza al cerrar (ESC o clic en overlay fuera del contenido)
  function closeModal(){
    try { window.AFINADOR?.destroy?.(); } catch(e){}
    try { appEvents.emit?.('modal:closed', { modal: 'afinador' }); } catch{}
    overlay.remove();
  }
  overlay.addEventListener('click', (e)=>{ if (e.target === overlay) closeModal(); });
  window.addEventListener('keydown', (e)=>{ if (e.key === 'Escape') closeModal(); }, { once: true });

}

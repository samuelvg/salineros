// src/ui/Menu.js
import { appEvents } from '../core/EventSystem.js';

export function wireMenu(){
  const menu = document.getElementById('app-menu');
  if (!menu) return;
  menu.addEventListener('click', (e)=>{
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const act = btn.dataset.action;
    if (act === 'abrir-calendario') appEvents.emit('ui:abrir-calendario');
    if (act === 'abrir-afinador')   appEvents.emit('ui:abrir-afinador');
    if (act === 'abrir-metronomo')  appEvents.emit('ui:abrir-metronomo');
  });

// Cerrar menú helper
function closeMenu() {
  if (menu.hasAttribute('open')) menu.removeAttribute('open');
}

// Cerrar al seleccionar acción
menu.addEventListener('click', (e)=>{
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  closeMenu();
});

// Cerrar al abrir cualquier modal
try { appEvents.on('modal:opened', closeMenu); } catch {}

// Cerrar con ESC si el menú está abierto
document.addEventListener('keydown', (e)=>{
  if (e.key === 'Escape' && menu.hasAttribute('open')) closeMenu();
});

// Cerrar al hacer click fuera
document.addEventListener('click', (e)=>{
  if (!menu.hasAttribute('open')) return;
  const inside = menu.contains(e.target);
  if (!inside) closeMenu();
});
}

// auto-wire on DOM ready (in case main doesn't call explicitly)
document.addEventListener('DOMContentLoaded', wireMenu);

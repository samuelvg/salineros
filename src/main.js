// ============================================
// Archivo: /src/main.js - Núcleo app (refactor sin lógica de calendario)
// ============================================

import { AppController } from './controllers/AppController.js';
import { getEnvironmentConfig } from './config/AppConfig.js';
import { appEvents } from './core/EventSystem.js';
import notificacionService from './services/notificacionService.js';

// Calendario: solo importamos la feature (módulo autónomo)
import * as CalendarFeature from './features/calendar.js';
import './ui/Menu.js';

// ----------------------------------------------------
// Registro de Service Worker
// ----------------------------------------------------
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const manifestHref = document.querySelector('link[rel="manifest"]')?.href;
    const baseURL = manifestHref ? new URL(manifestHref) : new URL(location.href);
    const swURL = new URL('sw.js', baseURL);
    const reg = await navigator.serviceWorker.register(swURL.pathname);
    console.log('Service Worker OK:', reg);
  } catch (err) {
    console.warn('SW registro falló:', err);
  }
}

// ----------------------------------------------------
// Manejo global de errores para UX y depuración
// ----------------------------------------------------
function setupGlobalErrorHandling() {
  window.addEventListener('unhandledrejection', (e) => {
    console.error('Promesa rechazada no manejada:', e.reason || e);
    try { appEvents.emit?.('ui:modal:error', { error: e.reason || e }); } catch {}
  });
  window.addEventListener('error', (e) => {
    console.error('Error global:', e.error || e.message || e);
  });
}

// ----------------------------------------------------
// App init
// ----------------------------------------------------
const cfg = getEnvironmentConfig();
const config = cfg;
console.log('🌍 Entorno detectado:', cfg.environment?.isDevelopment ? 'desarrollo' : 'producción');
console.log('🔗 Hostname:', cfg.environment?.hostname || location.hostname);

let app = null;

function setupAppEvents(appInstance) {
  // Estado de conexión (si tu AppController ya los emite)
  appEvents.on?.('app:online', () => console.log('🌐 Aplicación iniciada con conexión'));
  appEvents.on?.('app:offline', () => console.log('📴 Aplicación en modo offline'));

  // Sync feedback (si SyncManager los emite)
  appEvents.on?.('sync:complete', () => console.log('🔁 Sincronización OK'));
  appEvents.on?.('sync:error', (err) => console.error('Error de sincronización:', err?.error || err));
}

// Entrada unificada desde el menú (con gestión de body.modal-open y eventos)
appEvents.on?.('ui:abrir-calendario', () => {
  try {
    document.body.classList.add('modal-open');
    CalendarFeature.openCalendarModal();
    appEvents.emit?.('modal:opened', { modal: 'calendar' });
  } catch (e) {
    console.error(e);
    document.body.classList.remove('modal-open');
  }
});

appEvents.on?.('ui:abrir-afinador', async () => {
  try {
    const { openAfinadorModal } = await import('./features/afinador/AfinadorModal.js');
    document.body.classList.add('modal-open');
    openAfinadorModal();
    appEvents.emit?.('modal:opened', { modal: 'afinador' });
  } catch (e) {
    console.error(e);
    document.body.classList.remove('modal-open');
  }
});

appEvents.on?.('ui:abrir-metronomo', async () => {
  try {
    const { openMetronomoModal } = await import('./features/metronomo/MetronomoModal.js');
    document.body.classList.add('modal-open');
    openMetronomoModal();
    appEvents.emit?.('modal:opened', { modal: 'metronomo' });
  } catch (e) {
    console.error(e);
    document.body.classList.remove('modal-open');
  }
});

// Al cerrar cualquier modal, restaurar el body
appEvents.on?.('modal:closed', () => {
  document.body.classList.remove('modal-open');
});

// ----------------------------------------------------
// Listeners de UI (solo “enchufes”, sin lógica de calendario)
// ----------------------------------------------------
function wireUi() {
  // Botones del calendario (si existen)
  const openBtn = document.getElementById('open-calendar-btn');
  const closeBtn = document.getElementById('close-calendar-btn');

  if (openBtn) {
    openBtn.addEventListener('click', (e) => {
      e.preventDefault();
      CalendarFeature.openCalendarModal();
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      CalendarFeature.closeCalendarModal();
    });
  }

  // Accesibilidad: cerrar con Escape
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && CalendarFeature.isCalendarOpen()) {
      const btn = document.getElementById('close-calendar-btn');
      if (btn) btn.click();
      else CalendarFeature.closeCalendarModal();
    }
  });

  // Recalcular tamaños al redimensionar
  window.addEventListener('resize', () => {
    CalendarFeature.updateCalendarSize();
  });
}

// ----------------------------------------------------
// Boot
// ----------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
  try {
    console.log('🎵 Inicializando Los Salineros');
    setupGlobalErrorHandling();
    await registerServiceWorker();

    // Expone config a EventSystem por si lo usas para feature flags
    try { appEvents.updateConfig?.(config); } catch {}

    app = new AppController(config);
    setupAppEvents(app);

    if (config?.api?.debug) {
      // Facilita depuración en producción
      window.AplicacionSalineros = app;
      window.appEvents = appEvents;
      window.appConfig = config;
    }

    console.log('✅ Los Salineros - Aplicación inicializada correctamente');
  } catch (err) {
    console.error('💥 Error inicializando la app:', err);
    notificacionService?.toast?.('Error inicializando la aplicación', { type: 'error' });
  } finally {
    console.log('🎉 Aplicación lista para usar');
  }

  // La UI se cablea al final
  wireUi();
});

// Fallback: observar modales en el DOM por si algún feature no emite eventos
(function(){
  try{
    const update = ()=>{
      const anyOpen = !!document.querySelector('.modal.show:not(.hidden)');
      document.body.classList.toggle('modal-open', anyOpen);
    };
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, {subtree:true, attributes:true, attributeFilter:['class','open'], childList:true});
    window.addEventListener('keydown', (e)=>{ if(e.key==='Escape') setTimeout(update,0); });
    setInterval(update, 1000);
  }catch(e){}
})();

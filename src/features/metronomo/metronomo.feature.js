'use strict';

// 1) Guard: si el DOM del modal aún no está montado, salimos (por si se carga fuera de tiempo)
if (!document.querySelector('.metronomo-root')) {
  try { window.METRONOMO = window.METRONOMO || { arrancar: ()=>{}, detener: ()=>{} }; } catch {}
  // no ejecutamos nada más
} else {
  // === PEGA AQUÍ TODO EL CÓDIGO DEL <script> DEL METRÓNOMO ===
  // (tal cual, sin tocar los IDs ni la lógica)
/*************************************************
 * Metrónomo Pro (WebApp)
 * ------------------------------------------------
 * - Motor de audio con planificador de alta precisión
 *   usando el reloj de Web Audio API (audioContext.currentTime)
 * - Subdivisiones, acentos, compases variables y silencio por golpe
 * - Tap tempo, cuenta inicial, swing, auto-acelerar, temporizador
 * - Setlist/presets con persistencia (localStorage)
 * - Señalización visual + vibración (si el dispositivo soporta)
 * - Código y variables en español para facilitar mantenimiento
 **************************************************/

// ============================
// Estado global de la aplicación
// ============================
const estado = {
  andando: false,
  bpm: 100,
  beatsPorCompas: 4,
  subdivisiones: 1, // 1,2,3,4
  patronAcentos: [], // se rellena según beatsPorCompas
  volumen: 0.8,
  alturaHz: 1000, // frecuencia de clicks normales (Hz)
  countInCompases: 1,
  swingPorc: 0,
  vibrar: true,
  flash: true,
  // Auto-aceleración
  autoStep: 0, // +BPM
  autoCadaCompases: 8,
  compasesTranscurridos: 0,
  // Temporizador
  temporizadorMin: 0,
  temporizadorFin: null,
  // Planificador interno
  contexto: null,
  salida: null,
  gananciaMaestra: null,
  intervaloPlanificador: null,
  adelantoPlanificador: 0.1,   // segundos a programar por delante
  latidoSiguienteTiempo: 0,     // audioContext.currentTime del siguiente tick
  indiceGolpe: 0,               // golpe dentro del compás (0..beats-1)
  indiceSub: 0,                 // índice de subdivisión
  // Tap tempo
  taps: [],
  // Persistencia
  presets: [],
};

// ============================
// Utilidades
// ============================
const $ = sel => document.querySelector(sel);
const crear = (tag, attrs = {}) => {
  const el = document.createElement(tag);

  // props comunes
  if (attrs.className) el.className = attrs.className;
  if (attrs.textContent != null) el.textContent = attrs.textContent;
  if (attrs.innerHTML != null) el.innerHTML = attrs.innerHTML;

  // dataset: asignar clave a clave
  if (attrs.dataset && typeof attrs.dataset === 'object') {
    for (const [k, v] of Object.entries(attrs.dataset)) {
      el.dataset[k] = v != null ? String(v) : '';
    }
  }

  // resto de props/atributos
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className' || k === 'textContent' || k === 'innerHTML' || k === 'dataset') continue;
    if (k in el) {
      try { el[k] = v; } catch { el.setAttribute(k, v); }
    } else {
      el.setAttribute(k, v);
    }
  }

  return el;
};

function limitar(valor, min, max){ return Math.min(max, Math.max(min, valor)); }

function ahora(){ return (estado.contexto ? estado.contexto.currentTime : 0); }

function vibrar(patron){

function flashPantalla(){
  if(!estado.flash) return;
  const overlay = document.getElementById('pantalla_flash');
  if(!overlay) return;
  overlay.classList.add('activo');
  setTimeout(()=> overlay.classList.remove('activo'), 80);
}

  if(!estado.vibrar) return;
  if(navigator.vibrate){ navigator.vibrate(patron); }
}

function guardarLocal(){
  localStorage.setItem("metronomo_presets", JSON.stringify(estado.presets));
}

function cargarLocal(){
  try{
    estado.presets = JSON.parse(localStorage.getItem("metronomo_presets")||"[]");
    pintarListaPresets();
  }catch(e){ estado.presets = []; }
}

// ============================
// Motor de Audio (Web Audio API)
// ============================
function inicializarAudioSiHaceFalta(){
  if(estado.contexto) return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  estado.contexto = new AudioCtx();
  estado.salida = estado.contexto.destination;
  estado.gananciaMaestra = estado.contexto.createGain();
  estado.gananciaMaestra.gain.value = estado.volumen;
  estado.gananciaMaestra.connect(estado.salida);
}

// Programa un click en tiempo absoluto "cuando" (según reloj de audio)
// tipo: "fuerte" | "normal" | "silencio"; subIndex para subdivisiones
function programarClick(cuando, tipo, subIndex){
  if(tipo === "silencio") return; // no suena nada

  const osc = estado.contexto.createOscillator();
  const gain = estado.contexto.createGain();
  // Sonido: golpe fuerte más agudo y con ataque mayor
  const base = tipo === "fuerte" ? estado.alturaHz * 1.5 : estado.alturaHz;
  osc.type = "square"; // click definido
  osc.frequency.setValueAtTime(base, cuando);

  // Envolvente corta para click
  const pico = tipo === "fuerte" ? 0.001 : 0.002;
  const dur = 0.04; // 40 ms
  gain.gain.setValueAtTime(0.0001, cuando);
  gain.gain.linearRampToValueAtTime(tipo === "fuerte" ? 0.9 : 0.6, cuando + pico);
  gain.gain.exponentialRampToValueAtTime(0.0001, cuando + dur);

  osc.connect(gain); gain.connect(estado.gananciaMaestra);
  osc.start(cuando); osc.stop(cuando + dur + 0.01);

  // Vibración y flash visual sincronizados
  if(estado.flash && subIndex === 0){ // solo en el pulso principal
    const _idxBeat = estado.indiceGolpe;
    setTimeout(() => marcarPulsoVisual(_idxBeat), Math.max(0,(cuando - estado.contexto.currentTime)*1000));
  }
  if(estado.vibrar && subIndex === 0){
    const patronVibe = tipo === "fuerte" ? [50] : [25];
    // desfasar para coincidir con audio
    setTimeout(() => vibrar(patronVibe), Math.max(0,(cuando - estado.contexto.currentTime)*1000));
  }
}

function marcarPulsoVisual(idxCapturado){
  try{ flashPantalla(); }catch{}
  try{ if(estado.flash){ const lab = document.getElementById('pulso_etiqueta'); if(lab){ lab.classList.add('flash'); setTimeout(()=> lab.classList.remove('flash'), 90); } } }catch{}
  const caja = $("#pulso_visual");
  caja.classList.add("activo");
  setTimeout(()=> caja.classList.remove("activo"), 80);
  // actualiza etiqueta 1..beats
  const etiqueta = $("#pulso_etiqueta");
  // Usamos el índice capturado en el momento de planificar para evitar desfase 2-3-4-1
  const idx = (typeof idxCapturado === 'number') ? idxCapturado : estado.indiceGolpe;
  etiqueta.textContent = (idx % estado.beatsPorCompas) + 1;
}

function siguienteIntervaloSeg(){
  // duración del pulso principal en segundos
  const segPorBeat = 60.0 / estado.bpm;
  // swing: desplaza los pares (o la primera sub de corcheas) un % del espacio
  if(estado.subdivisiones === 2 && estado.swingPorc > 0){
    // subdivisión 2 (corcheas): alteramos la 2ª sub
    if(estado.indiceSub === 0){
      return segPorBeat * (1 - estado.swingPorc/200); // primera más corta
    } else {
      return segPorBeat * (1 + estado.swingPorc/200); // segunda más larga
    }
  }
  return segPorBeat / estado.subdivisiones;
}

function tipoGolpeActual(){
  // 0=subdivisiones internas suenan como normales salvo que estemos justo en inicio de pulso
  if(estado.indiceSub !== 0) return "normal";
  // golpe de inicio de pulso
  const tipo = estado.patronAcentos[estado.indiceGolpe] || "normal";
  return tipo;
}

function planificar(){
  const ahoraAudio = estado.contexto.currentTime;
  // programa notas por delante hasta cubrir adelantoPlanificador
  while(estado.latidoSiguienteTiempo < ahoraAudio + estado.adelantoPlanificador){
    const tipo = tipoGolpeActual();
    const subIndex = estado.indiceSub;
    programarClick(estado.latidoSiguienteTiempo, tipo, subIndex);

    // avanzar indices/subdivisiones
    estado.indiceSub++;
    if(estado.indiceSub >= estado.subdivisiones){
      estado.indiceSub = 0;
      estado.indiceGolpe = (estado.indiceGolpe + 1) % estado.beatsPorCompas;

      // cuando volvemos a 0, significa que completamos un compás
      if(estado.indiceGolpe === 0){
        estado.compasesTranscurridos++;
        // auto-aceleración
        if(estado.autoStep > 0 && estado.compasesTranscurridos % estado.autoCadaCompases === 0){
          fijarBPM(estado.bpm + estado.autoStep);
        }
        // temporizador
        if(estado.temporizadorFin && Date.now() >= estado.temporizadorFin){ detener(); }
      }
    }

    // avanzar tiempo del próximo tick
    estado.latidoSiguienteTiempo += siguienteIntervaloSeg();
  }
}

function arrancar(){
  inicializarAudioSiHaceFalta();
  estado.contexto.resume();
  estado.andando = true;
  estado.compasesTranscurridos = -estado.countInCompases; // usar compases negativos para count-in
  estado.indiceGolpe = 0; estado.indiceSub = 0;
  estado.latidoSiguienteTiempo = estado.contexto.currentTime + 0.05;

  // Si hay temporizador, calcula fin
  estado.temporizadorFin = estado.temporizadorMin > 0 ? Date.now() + estado.temporizadorMin*60*1000 : null;

  // Planificador periódico (colabora con reloj de audio)
  if(estado.intervaloPlanificador) clearInterval(estado.intervaloPlanificador);
  estado.intervaloPlanificador = setInterval(planificar, 25); // 25ms es suficiente

  // UI
  $("#estado_texto").textContent = "STOP";
  $("#anillo").classList.add("latido");
  // Asegurar que el primer pulso visible arranca en "1"
  const e = $("#pulso_etiqueta"); if (e) e.textContent = "1";
}

function detener(){
  estado.andando = false;
  if(estado.intervaloPlanificador){ clearInterval(estado.intervaloPlanificador); estado.intervaloPlanificador=null; }
  $("#estado_texto").textContent = "PLAY";
  $("#anillo").classList.remove("latido");
}

// ============================
// UI y enlace con estado
// ============================
function fijarBPM(n){
  estado.bpm = limitar(Math.round(n), 20, 300);
  $("#input_bpm").value = estado.bpm;
  $("#slider_bpm").value = estado.bpm;
}

function construirPatron(beats){
  estado.patronAcentos = Array.from({length:beats}, (_,i)=> i===0?"fuerte":"normal");
  pintarEditorAcentos();
}

function pintarEditorAcentos(){
  const cont = $("#acento_editor");
  cont.innerHTML = "";
  estado.patronAcentos.forEach((tipo, i)=>{
    const cel = crear("div", {className:"golpe", dataset:{tipo}});
    cel.setAttribute("data-tipo", tipo);
    cel.title = `Golpe ${i+1}: ${tipo}`;
    cel.innerHTML = `<span>${i+1}</span><small>${tipo==='silencio'?'ø':(tipo==='fuerte'?'F':'N')}</small>`;
    cel.addEventListener('click', ()=>{
      // ciclo fuerte -> normal -> silencio -> fuerte
      const actual = estado.patronAcentos[i];
      const siguiente = actual==='fuerte' ? 'normal' : (actual==='normal'?'silencio':'fuerte');
      estado.patronAcentos[i] = siguiente;
      pintarEditorAcentos();
    });
    cont.appendChild(cel);
  });
}

function pintarListaPresets(){
  const lista = $("#lista");
  lista.innerHTML = estado.presets.length?"":`<small style="color:var(--secundario)">Aún no hay presets. Configura y pulsa <b>Guardar</b>.</small>`;
  estado.presets.forEach((p, idx)=>{
    const fila = crear('div', {className:'preset'});
    const meta = crear('div', {className:'meta'});
    meta.innerHTML = `<b>${p.nombre||'Sin nombre'}</b><small style="color:var(--secundario)">${p.bpm} BPM · ${p.beatsPorCompas}/4 · sub ${p.subdivisiones}</small>`;
    const acc = crear('div', {className:'acciones'});
    const btnCargar = crear('button', {className:'btn ok', textContent:'Cargar'});
    const btnEliminar = crear('button', {className:'btn peligro', textContent:'✕'});
    btnCargar.addEventListener('click', ()=> cargarPreset(idx));
    btnEliminar.addEventListener('click', ()=> { estado.presets.splice(idx,1); guardarLocal(); pintarListaPresets(); });
    acc.append(btnCargar, btnEliminar);
    fila.append(meta, acc); lista.appendChild(fila);
  });
}

function capturarPresetActual(){
  return {
    nombre: $("#preset_nombre").value.trim() || `Preset ${new Date().toLocaleTimeString()}`,
    bpm: estado.bpm,
    beatsPorCompas: estado.beatsPorCompas,
    subdivisiones: estado.subdivisiones,
    patronAcentos: [...estado.patronAcentos],
    volumen: estado.volumen,
    alturaHz: estado.alturaHz,
    countInCompases: estado.countInCompases,
    swingPorc: estado.swingPorc,
    autoStep: estado.autoStep,
    autoCadaCompases: estado.autoCadaCompases,
  };
}

function cargarPreset(i){
  const p = estado.presets[i]; if(!p) return;
  detener();
  fijarBPM(p.bpm);
  estado.beatsPorCompas = p.beatsPorCompas;
  estado.subdivisiones = p.subdivisiones;
  estado.patronAcentos = p.patronAcentos || Array.from({length:p.beatsPorCompas}, (_,i)=> i===0?"fuerte":"normal");
  estado.volumen = p.volumen; $("#volumen").value = p.volumen;
  estado.alturaHz = p.alturaHz; $("#altura").value = p.alturaHz;
  estado.countInCompases = p.countInCompases; $("#count_in").value = p.countInCompases;
  estado.swingPorc = p.swingPorc; $("#swing").value = p.swingPorc;
  estado.autoStep = p.autoStep; $("#auto_step").value = p.autoStep;
  estado.autoCadaCompases = p.autoCadaCompases; $("#auto_cada").value = p.autoCadaCompases;
  $("#beats_por_compas").value = estado.beatsPorCompas; rellenarEditor();
}

function rellenarEditor(){
  // rellenar select beats 1..12 y pintar acentos
  const sel = $("#beats_por_compas");
  sel.innerHTML = Array.from({length:12}, (_,i)=>`<option value="${i+1}">${i+1}/4</option>`).join("");
  sel.value = estado.beatsPorCompas;
  if(!estado.patronAcentos.length || estado.patronAcentos.length !== estado.beatsPorCompas){
    construirPatron(estado.beatsPorCompas);
  } else {
    pintarEditorAcentos();
  }
}

// ============================
// TAP TEMPO
// ============================
function registrarTap(){
  const ahora = performance.now();
  estado.taps.push(ahora);
  // mantener últimas 8 mediciones
  if(estado.taps.length > 8) estado.taps.shift();
  if(estado.taps.length >= 3){
    // medias de intervalos
    const diffs = [];
    for(let i=1;i<estado.taps.length;i++) diffs.push(estado.taps[i]-estado.taps[i-1]);
    const media = diffs.reduce((a,b)=>a+b,0)/diffs.length;
    const bpm = limitar(Math.round(60000/media), 20, 300);
    fijarBPM(bpm);
    $("#tap_info").textContent = `= ${bpm} BPM`;
  } else {
    $("#tap_info").textContent = `Toca ${3-estado.taps.length}+ veces`;
  }
}

// ============================
// Eventos UI
// ============================
$("#btn_toggle").addEventListener('click', ()=>{
  if(!estado.andando) arrancar(); else detener();
});

$("#bpm_menos").addEventListener('click', ()=> fijarBPM(estado.bpm-1));
$("#bpm_mas").addEventListener('click', ()=> fijarBPM(estado.bpm+1));
$("#slider_bpm").addEventListener('input', e=> fijarBPM(e.target.value));
$("#input_bpm").addEventListener('change', e=> fijarBPM(e.target.value));
$("#tap_tempo").addEventListener('click', registrarTap);

$("#beats_por_compas").addEventListener('change', e=>{ estado.beatsPorCompas = parseInt(e.target.value,10); construirPatron(estado.beatsPorCompas); });
$("#subdivisiones").addEventListener('change', e=> estado.subdivisiones = parseInt(e.target.value,10));

$("#volumen").addEventListener('input', e=>{ estado.volumen = parseFloat(e.target.value); if(estado.gananciaMaestra) estado.gananciaMaestra.gain.value = estado.volumen;});
$("#altura").addEventListener('input', e=> estado.alturaHz = parseInt(e.target.value,10));
$("#count_in").addEventListener('input', e=> estado.countInCompases = parseInt(e.target.value,10));
$("#swing").addEventListener('input', e=> estado.swingPorc = parseInt(e.target.value,10));

$("#auto_step").addEventListener('change', e=> estado.autoStep = parseInt(e.target.value,10));
$("#auto_cada").addEventListener('change', e=> estado.autoCadaCompases = parseInt(e.target.value,10));

$("#temporizador_min").addEventListener('change', e=> estado.temporizadorMin = parseInt(e.target.value,10));

$("#ui_vibracion").addEventListener('change', e=> estado.vibrar = e.target.checked);
$("#ui_flash_pantalla").addEventListener('change', e=> estado.flash = e.target.checked);

// Guardar / borrar presets
$("#preset_guardar").addEventListener('click', ()=>{ estado.presets.push(capturarPresetActual()); guardarLocal(); pintarListaPresets(); $("#preset_nombre").value=""; });
$("#preset_borrar_todo").addEventListener('click', ()=>{ if(confirm('¿Seguro que quieres borrar todos los presets?')){ estado.presets = []; guardarLocal(); pintarListaPresets(); }});

// Accesos de teclado (útil en escritorio)
// Nota: Solo interceptamos la barra espaciadora si el metrónomo está visible
const __metronomoKeydownHandler__ = (e) => {
  // Soportar ' ' y 'Space' según navegador
  if (e.code === 'Space' || e.key === ' ') {
    const btn = $("#btn_toggle");
    const root = document.querySelector('.metronomo-root');
    const visible = !!(root && root.offsetParent !== null);
    if (btn && visible) {
      e.preventDefault();
      btn.click();
    }
  }
  if (e.key === 'ArrowUp' && visible) fijarBPM(estado.bpm + 1);
  if (e.key === 'ArrowDown' && visible) fijarBPM(estado.bpm - 1);
};
window.addEventListener('keydown', __metronomoKeydownHandler__);

// Limpieza defensiva si la página se descarga
window.addEventListener('unload', () => {
  try { window.removeEventListener('keydown', __metronomoKeydownHandler__); } catch {}
});

// Prepara UI inicial
fijarBPM(estado.bpm);
rellenarEditor();
cargarLocal();

// PWA mínima (opcional): permitir instalación si el usuario guarda la página
// Nota: para mantener un único archivo, no registramos service worker aquí.
  // Al final del archivo (exponer API para cerrar modal limpiamente):
  try { window.METRONOMO = { arrancar, detener, cleanup(){ try { window.removeEventListener('keydown', __metronomoKeydownHandler__); } catch {} } }; } catch {}
}

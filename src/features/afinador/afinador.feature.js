(() => {
  'use strict';

  // Estabilidad extra para el nombre de nota
  const NOTE_DWELL_MS = 200; // tiempo mínimo antes de cambiar el label
  const NOTE_HYSTERESIS_CENTS = 12; // margen para evitar parpadeo en fronteras
  let _displayedNote = null; let _candidateNote = null; let _candidateSince = 0;

  // Early exit if container not present (when script loads fuera del modal)
  if (!document.querySelector('.afinador-root')) {
    try { window.AFINADOR = window.AFINADOR || {}; } catch(e){}
    return;
  }


  
  const root = document.querySelector('.afinador-root');
// ===== Parámetros de suavizado y UX =====
  const SMOOTH_TAU_MS = 420;
  const DEAD_BAND_CENTS = 0.6;
  const MEDIAN_WINDOW = 7;
  const LOCK_HOLD_MS = 450;
  const SPRING_K = 12;
  const DAMPING_C = 6;

  const SILENCE_RMS = 0.005;     // por debajo: silencio → congelar UI y ahorrar CPU
  const LOOP_MS = 33;            // ~30Hz
  const FFT_SIZE = 8192;         // equilibrio precisión/latencia

  // ===== Estado global =====
  const state = {
    ctx: null,
    stream: null,
    source: null,
    analyser: null,
    nodes: { hpf: null, lpf: null },
    running: false,
    lastUpdate: 0,

    // preferencias
    viewMode: localStorage.getItem('viewMode') || 'needle',
    mode: localStorage.getItem('mode') || 'guitar',
    targetStringNote: localStorage.getItem('targetStringNote') || '',
    A4: parseFloat(localStorage.getItem('A4') || '440'),
    useFlats: localStorage.getItem('useFlats') === 'true',
    autoResume: JSON.parse(localStorage.getItem('autoResume') ?? 'true'),
    keepAwake: JSON.parse(localStorage.getItem('keepAwake') ?? 'true'),
    preferredDeviceId: localStorage.getItem('micDeviceId') || '',
    notch50: JSON.parse(localStorage.getItem('notch50') ?? 'false'),
    haptics: JSON.parse(localStorage.getItem('haptics') ?? 'true'),


    confidenceThreshold: 0.88,
    _work: null,      // buffers YIN
    _anBuf: null,     // buffer del analyser
    _keepAlive: null, // {src,gain}
    _wakeLock: null,  // wake lock handle

    // suavizado
    smooth: {
      smoothedCents: 0, lastTs: 0, history: [],
      holdUntil: 0, targetCents: 0, angleDeg: 0, angleVel: 0,
      _lastPhysTs: 0
    }
  };

  // ===== DOM =====
  const els = {
    micToggle: document.getElementById('micToggle'),
    retryBtn: document.getElementById('retryBtn'),
    status: document.getElementById('status'),

    modeChips: document.getElementById('modeChips'),
    tags: Array.from(document.querySelectorAll('.modes .tag')),
    stringsBox: document.getElementById('stringsBox'),

    a4Range: document.getElementById('a4Range'),
    a4Number: document.getElementById('a4Number'),
    a4Readout: document.getElementById('a4Readout'),
    footerA4: document.getElementById('footerA4'),
    useFlats: document.getElementById('useFlats'),
    autoResume: document.getElementById('autoResume'),
    keepAwake: document.getElementById('keepAwake'),

    viewNeedle: document.getElementById('viewNeedle'),
    viewStrobe: document.getElementById('viewStrobe'),

    needle: document.querySelector('.needle'),
    note: document.getElementById('note'),
    diff: document.getElementById('diff'),
    lockpill: document.getElementById('lockpill'),
    rmsBar: document.getElementById('rmsBar'),
    leftHint: document.getElementById('leftHint'),
    rightHint: document.getElementById('rightHint'),
    strobe: document.getElementById('strobe'),

    micSelect: document.getElementById('micSelect'),
    notch50: document.getElementById('notch50'),
    haptics: document.getElementById('haptics'),
    clipIcon: document.getElementById('clipIcon'),

    errorBanner: document.getElementById('errorBanner'),
  };

  // ===== Utilidades musicales =====
  const noteNamesSharp = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
  const noteNamesFlat  = ['C','D♭','D','E♭','E','F','G♭','G','A♭','A','B♭','B'];
  const A4 = () => state.A4;

  function freqToNote(freq){
    const n = Math.round(12 * Math.log2(freq / A4()) + 69);
    const names = state.useFlats ? noteNamesFlat : noteNamesSharp;
    const name = names[(n+1200) % 12];
    const octave = Math.floor(n/12) - 1;
    const ref = A4() * Math.pow(2, (n - 69)/12);
    const cents = 1200 * Math.log2(freq / ref);
    return { name, octave, cents, midi: n, ref };
  }

  // rangos por modo
  const MODE_RANGES = {
    laud:       { minF: 80,  maxF: 1200, hp: 60, lp: 1800 },
    guitar:     { minF: 70,  maxF: 1100, hp: 55, lp: 1500 },
    bass:       { minF: 30,  maxF: 500,  hp: 20, lp: 900  },
    contrabajo:{ minF: 30,  maxF: 500,  hp: 20, lp: 900  },
    ukulele:    { minF: 250, maxF: 1500, hp: 120, lp: 2200 },
    timple:     { minF: 250, maxF: 1700, hp: 130, lp: 2400 },
    bandurria:  { minF: 250, maxF: 2000, hp: 150, lp: 2600 },
    violin:     { minF: 190, maxF: 2000, hp: 110, lp: 2600 },
    cello:      { minF: 60,  maxF: 800,  hp: 40, lp: 1200 },
    voice:      { minF: 70,  maxF: 1200, hp: 50, lp: 1800 },
  };

  // cuerdas por modo (presets comunes)
  const STRINGS_BY_MODE = {
    guitar:   ['E2','A2','D3','G3','B3','E4'],
    bass:     ['E1','A1','D2','G2'],
    contrabajo: ['E1','A1','D2','G2'],
    ukulele:  ['G4','C4','E4','A4'],
    violin:   ['G3','D4','A4','E5'],
    cello:    ['C2','G2','D3','A3'],
    laud:     ['G#2', 'C#3', 'F#3', 'B3', 'E4', 'A4'],
    bandurria:['G#3', 'C#4', 'F#4', 'B4', 'E5', 'A5'],
    timple:   ['G4', 'C5', 'E4', 'A4', 'D5'],
    // timple/bandurria/voice → cromático
  };

  
  async function listMics(){
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter(d => d.kind === 'audioinput');
    } catch(e){ return []; }
  }
  async function populateMicSelect(){
    if (!els.micSelect) return;
    const mics = await listMics();
    const prev = state.preferredDeviceId || '';
    els.micSelect.innerHTML = '';
    const opt0 = document.createElement('option');
    opt0.value = ''; opt0.textContent = mics.length ? 'Predeterminado' : 'Micrófono (pide permiso)';
    els.micSelect.appendChild(opt0);
    for (const d of mics){
      const o = document.createElement('option');
      o.value = d.deviceId; o.textContent = d.label || 'Micrófono';
      if (prev && d.deviceId === prev) o.selected = true;
      els.micSelect.appendChild(o);
    }
  }
  async function restart(){ await stop(); await start(); }

  // ===== Cadena de audio =====
  async function start() {
    try{
      if (!state.ctx) {
        state.ctx = new (window.AudioContext || window.webkitAudioContext)();
      }

      // pedir micro si no lo tenemos o si acabó
      if (!state.stream || !state.stream.active) {
        try {
      state.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        ...(state.preferredDeviceId ? { deviceId: { exact: state.preferredDeviceId } } : {})
      }
    });
    } catch(err) {
      if (state.preferredDeviceId && (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError')) {
        // Retry without deviceId
        state.preferredDeviceId = '';
        localStorage.removeItem('micDeviceId');
        state.stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
      } else { throw err; }
    }
      }
      els.errorBanner.hidden = true;

      // construir o reaprovechar la cadena
      if (!state.source) state.source = state.ctx.createMediaStreamSource(state.stream);
      if (!state.nodes.hpf) state.nodes.hpf = state.ctx.createBiquadFilter();
      if (!state.nodes.lpf) state.nodes.lpf = state.ctx.createBiquadFilter();
      if (state.notch50 && !state.nodes.notch) { state.nodes.notch = state.ctx.createBiquadFilter(); state.nodes.notch.type = 'notch'; state.nodes.notch.Q.value = 30; }
      if (!state.analyser) { state.analyser = state.ctx.createAnalyser(); state.analyser.fftSize = FFT_SIZE; }
      if (!state.nodes.sink) { state.nodes.sink = state.ctx.createGain(); state.nodes.sink.gain.value = 0.0; }

      // (opcional) preparar AudioWorklet (no obligatorio, mantenemos fallback de analizador)
      try {
        if (state.ctx.audioWorklet && !state._workletLoaded) {
          await state.ctx.audioWorklet.addModule('src/features/afinador/pitch-worklet.js');
          state._workletLoaded = true;
          state.workletNode = new AudioWorkletNode(state.ctx, 'pitch-detector');
          state.workletNode.port.onmessage = (ev)=>{ state._workletDet = ev.data; /* {freq,confidence,rms} */ };
          if (state.nodes.notch) { state.nodes.notch.connect(state.workletNode); } else { state.nodes.lpf.connect(state.workletNode); }
          state.workletNode.connect(state.nodes.sink);
        }
      } catch(e){ /* ignore */ }


      // config filtros según modo (en caliente, sin cortar audio)
      const { hp, lp } = MODE_RANGES[state.mode] || MODE_RANGES.guitar;
      state.nodes.hpf.type = 'highpass'; state.nodes.hpf.frequency.value = hp;
      state.nodes.lpf.type = 'lowpass';  state.nodes.lpf.frequency.value = lp;
      if (state.nodes.notch) state.nodes.notch.frequency.value = (state.notch50 ? 50 : 60);

      // (re)conexión idempotente
      disconnectAll();
      state.source.connect(state.nodes.hpf).connect(state.nodes.lpf).connect(state.analyser);

      // keep-alive del AudioContext (inaudible)
      ensureKeepAlive();

      // wake lock si procede
      if (state.keepAwake) { acquireWakeLock().catch(()=>{}); }

      ensureAnalyserBuffer();
      resetSmoothing();

      await state.ctx.resume();

      state.running = true;
      setMicToggleUI(true);
      setStatus('Escuchando…');
      state.lastUpdate = 0;
      requestAnimationFrame(loop);

      // reintentos si una pista termina
      state.stream.getAudioTracks().forEach(tr => {
        tr.onended = () => {
          if (state.autoResume) {
            setStatus('El micrófono se cerró, reintentando…');
            start().catch(()=>{});
          }
        };
      });
    } catch(err){
      console.error(err);
      setStatus('Permiso denegado / sin mic');
      els.errorBanner.hidden = false;
      setMicToggleUI(false);
      state.running = false;
    state.workletNode = null;
    }
  }

  function disconnectAll(){
    try{
      if (state.source) state.source.disconnect();
      if (state.nodes.hpf) state.nodes.hpf.disconnect();
      if (state.nodes.lpf) state.nodes.lpf.disconnect();
      if (state.analyser) state.analyser.disconnect();
    }catch(e){}
  }

  
function rebuildChain(){
  if (!(state.stream && state.ctx)) return;
  try{ state.source && state.source.disconnect(); }catch(e){}
  try{ state.nodes.hpf && state.nodes.hpf.disconnect(); }catch(e){}
  try{ state.nodes.lpf && state.nodes.lpf.disconnect(); }catch(e){}
  try{ state.nodes.notch && state.nodes.notch.disconnect(); }catch(e){}
  try{ state.analyser && state.analyser.disconnect(); }catch(e){}
  try{ state.nodes.sink && state.nodes.sink.disconnect(); }catch(e){}
  try{ state.workletNode && state.workletNode.disconnect(); }catch(e){}

  if (!state.source) state.source = state.ctx.createMediaStreamSource(state.stream);
  if (!state.nodes.hpf) state.nodes.hpf = state.ctx.createBiquadFilter();
  if (!state.nodes.lpf) state.nodes.lpf = state.ctx.createBiquadFilter();
  if (state.notch50 && !state.nodes.notch) { state.nodes.notch = state.ctx.createBiquadFilter(); state.nodes.notch.type='notch'; state.nodes.notch.Q.value = 30; }
  if (!state.analyser) { state.analyser = state.ctx.createAnalyser(); state.analyser.fftSize = FFT_SIZE; }
  if (!state.nodes.sink) { state.nodes.sink = state.ctx.createGain(); state.nodes.sink.gain.value = 0.0; }

  const { hp, lp } = MODE_RANGES[state.mode] || MODE_RANGES.guitar;
  state.nodes.hpf.type='highpass'; state.nodes.hpf.frequency.value = hp;
  state.nodes.lpf.type='lowpass';  state.nodes.lpf.frequency.value = lp;
  if (state.nodes.notch) state.nodes.notch.frequency.value = (state.notch50 ? 50 : 60);

  // conectar cadena
  state.source.connect(state.nodes.hpf);
  state.nodes.hpf.connect(state.nodes.lpf);
  if (state.nodes.notch) {
    state.nodes.lpf.connect(state.nodes.notch);
    state.nodes.notch.connect(state.analyser);
    state.nodes.notch.connect(state.nodes.sink);
  } else {
    state.nodes.lpf.connect(state.analyser);
    state.nodes.lpf.connect(state.nodes.sink);
  }

  // reconectar worklet si estaba cargado
  if (state._workletLoaded) {
    try{
      if (state.workletNode) state.workletNode.disconnect();
      state.workletNode = new AudioWorkletNode(state.ctx, 'pitch-detector');
      state.workletNode.port.onmessage = (ev)=>{ state._workletDet = ev.data; };
      if (state.nodes.notch) { state.nodes.notch.connect(state.workletNode); }
      else { state.nodes.lpf.connect(state.workletNode); }
      state.workletNode.connect(state.nodes.sink);
    }catch(e){}
  }
}

  async function stop(){
    state.running = false;
    state.workletNode = null;
    setMicToggleUI(false);
    setStatus('Detenido');

    disconnectAll();

    if (state._keepAlive){
      try { state._keepAlive.src.stop(); } catch(e){}
      try { state._keepAlive.gain.disconnect(); } catch(e){}
      state._keepAlive = null;
    }

    // no cerramos el stream para permitir reanudar rápido; si quieres forzar cierre:
    // state.stream?.getTracks().forEach(t=>t.stop()); state.stream = null;

    try { await state.ctx?.suspend(); } catch(e){}

    releaseWakeLock().catch(()=>{});
  }

  function ensureKeepAlive(){
    if (state._keepAlive) return;
    const src = state.ctx.createConstantSource();
    const gain = state.ctx.createGain();
    gain.gain.value = 0; // completamente inaudible, pero mantiene vivo el contexto
    src.connect(gain).connect(state.ctx.destination);
    try { src.start(); } catch(e){}
    state._keepAlive = { src, gain };
  }

  // Wake Lock pantalla
  async function acquireWakeLock(){
    if (!('wakeLock' in navigator)) return;
    try{
      if (state._wakeLock) { try{ await state._wakeLock.release(); }catch(e){} }
      state._wakeLock = await navigator.wakeLock.request('screen');
      state._wakeLock.addEventListener('release', () => {
        // volver a solicitar si el usuario sigue queriendo mantenerla despierta
        if (state.keepAwake && document.visibilityState === 'visible') {
          acquireWakeLock().catch(()=>{});
        }
      });
    }catch(e){ /* algunos navegadores no lo permiten sin PWA/fullscreen */ }
  }
  async function releaseWakeLock(){
    try{ await state._wakeLock?.release(); }catch(e){}
    state._wakeLock = null;
  }

  // ===== UI helpers =====
  function setMicToggleUI(on){
    if (els.micToggle) { els.micToggle.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    if (els.micToggle) { els.micToggle.textContent = on ? 'Detener mic' : 'Iniciar mic'; }
  }
  function setStatus(s){ els.status.textContent = s; }

  function setMode(mode){
    state.mode = mode;
    localStorage.setItem('mode', mode);

    els.tags.forEach(b=>{
      const active = b.dataset.mode === mode;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });

    // re-render de cuerdas
    renderStringsForMode(mode);

    // actualizar filtros en caliente si ya existe el grafo
    const r = MODE_RANGES[mode] || MODE_RANGES.guitar;
    if (state.nodes.hpf) state.nodes.hpf.frequency.value = r.hp;
    if (state.nodes.lpf) state.nodes.lpf.frequency.value = r.lp;

    // reset de YIN (por si cambia ventana efectiva)
    state._work = null;
  }

  function setView(view){
    state.viewMode = view;
    localStorage.setItem('viewMode', view);
    els.viewNeedle.classList.toggle('active', view==='needle');
    els.viewStrobe.classList.toggle('active', view==='strobe');
    els.viewNeedle.setAttribute('aria-selected', String(view==='needle'));
    els.viewStrobe.setAttribute('aria-selected', String(view==='strobe'));
  }

  function setA4(v){
    state.A4 = Math.min(480, Math.max(400, Number(v) || 440));
    localStorage.setItem('A4', String(state.A4.toFixed(1)));
    els.a4Range.value = String(state.A4);
    els.a4Number.value = String(state.A4.toFixed(1));
    els.a4Readout.textContent = `A4=${state.A4.toFixed(1)} Hz`;
    els.footerA4.textContent = `A4=${state.A4.toFixed(1)} Hz`;
  }

  function setTargetString(note){
    state.targetStringNote = note || '';
    localStorage.setItem('targetStringNote', state.targetStringNote);
    const btns = els.stringsBox.querySelectorAll('button.string');
    btns.forEach(b=>{
      const active = b.dataset.note === state.targetStringNote;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
  }

  function advanceString(){
    const preset = STRINGS_BY_MODE[state.mode] || [];
    if (!preset.length) return;
    const idx = Math.max(0, preset.indexOf(state.targetStringNote));
    const next = preset[(idx + 1) % preset.length];
    setTargetString(next);
  }

  // ===== Cuerdas dinámicas =====
// ===== Cuerdas dinámicas =====
  function renderStringsForMode(mode){
    const preset = STRINGS_BY_MODE[mode] || [];
    const sb = els.stringsBox;
    sb.innerHTML = '';

    if (!preset.length){
      const p = document.createElement('p');
      p.className = 'help';
      p.textContent = 'Modo cromático (sin cuerdas predefinidas).';
      sb.appendChild(p);
      setTargetString('');
      return;
    }
    for (const n of preset){
      const b = document.createElement('button');
      b.className = 'string';
      b.type = 'button';
      b.dataset.note = n;
      b.setAttribute('aria-pressed','false');
      b.textContent = n.replace('b','♭').replace('#','♯');
      b.addEventListener('click', () => setTargetString(n));
      sb.appendChild(b);
    }
    const clear = document.createElement('button');
    clear.className = 'linklike';
    clear.type = 'button';
    clear.textContent = 'Quitar cuerda';
    clear.title = 'Quitar selección de cuerda';
    clear.addEventListener('click', () => setTargetString(''));
    sb.appendChild(clear);

    // coherencia con selección previa
    const presetHas = preset.includes(state.targetStringNote);
    setTargetString(presetHas ? state.targetStringNote : '');
  }

  // ===== Detección de tono (YIN con buffers reusables) =====
  const MAX_FRAME = 8192;
  function ensureWork(windowN, minLag, maxLag){
    if (!state._work || state._work.N !== windowN || state._work.maxLag !== maxLag){
      state._work = {
        N: windowN, minLag, maxLag,
        buf: new Float32Array(windowN),
        diff: new Float32Array(maxLag + 1),
        cmndf: new Float32Array(maxLag + 1),
        hann: buildHann(windowN)
      };
    }
    return state._work;
  }
  function buildHann(N){
    const w = new Float32Array(N);
    const twoPi = 2*Math.PI;
    for (let i=0;i<N;i++) w[i] = 0.5*(1 - Math.cos(twoPi * i / (N-1)));
    return w;
  }

  function detectPitch(frame, sampleRate, minF, maxF){
    const minLag = Math.floor(sampleRate / maxF);
    const maxLag = Math.floor(sampleRate / Math.max(1, minF));
    const windowN = Math.min(MAX_FRAME, Math.max(1024, maxLag * 4));
    if (frame.length < windowN) return null;

    const w = ensureWork(windowN, minLag, maxLag);
    const { buf, diff, cmndf, hann } = w;

    const off = frame.length - windowN;
    buf.set(frame.subarray(off));

    let sumSq = 0;
    for (let i=0;i<windowN;i++){
      const s = buf[i] * hann[i];
      buf[i] = s;
      sumSq += s*s;
    }
    const rms = Math.sqrt(sumSq/windowN);
    if (rms < SILENCE_RMS) return { silent: true, rms };

    diff.fill(0);
    for (let tau=minLag; tau<=maxLag; tau++){
      let d = 0;
      for (let i=0;i<windowN - tau; i++){
        const v = buf[i] - buf[i+tau];
        d += v*v;
      }
      diff[tau] = d;
    }

    cmndf[0] = 1;
    let running = 0;
    for (let tau=1; tau<=maxLag; tau++){
      running += diff[tau];
      cmndf[tau] = diff[tau] * tau / (running || 1);
    }

    const base = state.confidenceThreshold;
    // Umbral dinámico según RMS: más permisivo con señal alta, más estricto con señal baja
    const adj = base - 0.12 * Math.tanh((rms - 0.02)*40);
    const thresh = Math.max(0.6, Math.min(0.97, adj));
    let tau = -1;
    for (let t=minLag; t<=maxLag; t++){
      if (cmndf[t] < thresh){
        while (t+1<=maxLag && cmndf[t+1] < cmndf[t]) t++;
        tau = t; break;
      }
    }
    if (tau === -1){
      let minVal = Infinity, minIdx = -1;
      for (let t=minLag; t<=maxLag; t++){
        if (cmndf[t] < minVal){ minVal = cmndf[t]; minIdx = t; }
      }
      tau = minIdx;
    }

    const prev = Math.max(minLag, tau-1);
    const next = Math.min(maxLag, tau+1);
    const a = cmndf[prev], b = cmndf[tau], c = cmndf[next];
    const denom = (a - 2*b + c);
    const shift = denom !== 0 ? 0.5 * (a - c) / denom : 0;
    const tauRefined = Math.max(minLag, Math.min(maxLag, tau + shift));

    let freq = sampleRate / tauRefined;

    const tau2 = Math.round(tauRefined/2);
    if (tau2 >= minLag && tau2 <= maxLag){
      if (cmndf[tau2] + 0.02 < cmndf[Math.round(tauRefined)]) {
        freq = sampleRate / tau2;
      }
    }

    const confidence = 1 - cmndf[Math.round(tauRefined)];
    return { freq, confidence, rms };
  }

  // analyser buffer
  function ensureAnalyserBuffer(){
    if (!state.analyser) return;
    const need = state.analyser.fftSize;
    if (!state._anBuf || state._anBuf.length !== need){
      state._anBuf = new Float32Array(need);
    }
  }

  // ===== Suavizado de cents y física =====
  function resetSmoothing(){
    const s = state.smooth;
    s.smoothedCents = 0; s.lastTs = performance.now(); s.history = [];
    s.holdUntil = 0; s.targetCents = 0; s.angleDeg = 0; s.angleVel = 0; s._lastPhysTs = 0;
  }
  function pushHistory(c){
    const h = state.smooth.history;
    h.push(c);
    if (h.length > MEDIAN_WINDOW) h.shift();
  }
  function median(arr){
    if (arr.length === 0) return 0;
    const a = arr.slice().sort((x,y)=>x-y);
    const mid = Math.floor(a.length/2);
    return a.length % 2 ? a[mid] : (a[mid-1]+a[mid])/2;
  }
  function stableCents(rawCents, confidence, ts){
    const s = state.smooth;
    const dt = Math.max(0, ts - (s.lastTs || ts)); s.lastTs = ts;
    pushHistory(rawCents);
    let med = median(s.history);
    if (Math.abs(med - s.smoothedCents) < DEAD_BAND_CENTS) med = s.smoothedCents;
    const alpha = 1 - Math.exp(-dt / SMOOTH_TAU_MS);
    s.smoothedCents = s.smoothedCents + alpha * (med - s.smoothedCents);
    if (Math.abs(s.smoothedCents) < 3 && confidence > 0.9) s.holdUntil = ts + LOCK_HOLD_MS;
    if (ts < s.holdUntil && Math.abs(s.smoothedCents) < 7) {
      s.smoothedCents = Math.sign(s.smoothedCents) * Math.min(Math.abs(s.smoothedCents), 1.2);
    }
    return s.smoothedCents;
  }
  function stepNeedlePhysics(targetCents, ts){
    const s = state.smooth;
    const dt = Math.max(0.016, (ts - (s._lastPhysTs || ts)) / 1000);
    s._lastPhysTs = ts;
    const target = Math.max(-50, Math.min(50, targetCents));
    const degTarget = target * (60/50);
    const damp = (state.damping || DAMPING_C);
    const acc = -SPRING_K * (s.angleDeg - degTarget) - damp * s.angleVel;
    s.angleVel += acc * dt;
    s.angleDeg = Math.max(-60, Math.min(60, s.angleDeg + s.angleVel * dt));
    els.needle.style.transform = `translateX(-50%) rotate(${s.angleDeg}deg)`;
  }

  // ===== Render principal =====
  function loop(ts){
    if (!state.running || !state.analyser) return;
    if (ts && (ts - state.lastUpdate) < LOOP_MS) { requestAnimationFrame(loop); return; }
    state.lastUpdate = ts || 0;

    ensureAnalyserBuffer();
    state.analyser.getFloatTimeDomainData(state._anBuf);
    // clip detect
    let peak = 0; for (let i=0;i<state._anBuf.length;i++){ const v = Math.abs(state._anBuf[i]); if (v>peak) peak=v; }
    if (els.clipIcon) els.clipIcon.hidden = !(peak > 0.98);

    const range = MODE_RANGES[state.mode] || MODE_RANGES.guitar;
    const det = detectPitch(state._anBuf, (state.ctx||state.analyser.context).sampleRate, range.minF, range.maxF);

    if (!det || det.silent){
      renderIdle(ts, det?.rms ?? 0);
      requestAnimationFrame(loop);
      return;
    }

    let { freq, confidence, rms } = det;
    if (state.targetStringNote){
      const targetHz = midiFromNoteName(state.targetStringNote);
      if (targetHz){ freq = snapToNearestOctave(freq, targetHz); }
    }

    const n = freqToNote(freq);
    const centsStable = stableCents(n.cents, confidence, ts);
    state.damping = (confidence > 0.9) ? 8 : (confidence > 0.8 ? 6.5 : 5);
    renderAll(n, rms, confidence, centsStable, ts);
    requestAnimationFrame(loop);
  }

  function renderIdle(ts, rms){
    els.diff.textContent = '—';
    els.note.textContent = '—';
    els.lockpill.textContent = '—';
    const rmsPctIdle = Math.max(0, Math.min(1, (rms||0) * 6)) * 100;
    if (els.rmsBar){ els.rmsBar.style.width = `${rmsPctIdle}%`; }
els.rmsBar.style.width = `${rmsPctIdle}%`;
    if (els.rmsBar){ els.rmsBar.setAttribute('aria-valuenow', String(rmsPctIdle.toFixed(0))); }
    stepNeedlePhysics(0, ts || performance.now());
    if (state.viewMode === 'strobe') drawStrobe(0); else clearStrobe();
  }

  function renderAll(n, rms, confidence, centsStable, ts){
    // Suavizado textual de nota (dwell + histéresis)
    if (!_displayedNote) { _displayedNote = `${n.name}${n.octave}`; _candidateNote = _displayedNote; _candidateSince = ts||performance.now(); }
    const newName = `${n.name}${n.octave}`;
    const now = ts||performance.now();
    const nameChanged = newName !== _displayedNote;
    if (nameChanged) {
      // solo aceptar cambio si llevamos NOTE_DWELL_MS con el mismo candidato y estamos fuera de histéresis
      if (_candidateNote !== newName) { _candidateNote = newName; _candidateSince = now; }
      const dwellOk = (now - _candidateSince) >= NOTE_DWELL_MS;
      const farFromBorder = Math.abs(centsStable) > NOTE_HYSTERESIS_CENTS;
      if (dwellOk && farFromBorder) {
        _displayedNote = newName;
      }
    }

    els.note.textContent = _displayedNote;
    const cents = Math.max(-50, Math.min(50, centsStable));
    const centsAbs = Math.abs(cents);
    els.diff.textContent = `${cents>=0?'+':''}${cents.toFixed(1)} ¢`;

    let pill = 'AJUSTA', color = 'var(--bad)';
    if (centsAbs < 3 && confidence > 0.9) {
      pill = 'LOCK'; color = 'var(--ok)';
      if (!state._wasLock && state.haptics && 'vibrate' in navigator) { try{ navigator.vibrate(10); }catch(e){} }
      state._wasLock = true;
      state._lockSince = state._lockSince || ts;
    } else {
      state._wasLock = false;
      state._lockSince = 0;
    }
    if (centsAbs < 10 && !(centsAbs < 3 && confidence > 0.9)) { pill = 'CASI'; color = 'var(--warn)'; }
    els.lockpill.textContent = pill;
    els.lockpill.style.background = color;

    els.leftHint.style.opacity = cents > 1 ? 1 : 0.3;
    els.rightHint.style.opacity = cents < -1 ? 1 : 0.3;

    const rmsPct = Math.max(0, Math.min(1, (rms||0) * 6)) * 100;
    if (els.rmsBar){ els.rmsBar.setAttribute('aria-valuenow', String(rmsPct.toFixed(0))); }
    if (els.rmsBar){ els.rmsBar.style.width = `${rmsPct}%`; }

    stepNeedlePhysics(cents, ts);
    if (state.viewMode === 'strobe') drawStrobe(cents); else clearStrobe();

    // auto-advance string after 1s lock
    if (state._lockSince && (ts - state._lockSince) > 1000) { try{ advanceString(); state._lockSince = 0; }catch(e){} }
  }

  // ===== Estrobo HiDPI =====
  let sctx;
  function setupStrobeCanvas(){
    const c = els.strobe;
    sctx = c.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const cssW = c.clientWidth || 600;
    const cssH = c.clientHeight || 80;
    c.width  = Math.floor(cssW * dpr);
    c.height = Math.floor(cssH * dpr);
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    clearStrobe();
  }
  function clearStrobe(){
    if (!sctx) return;
    const c = els.strobe;
    sctx.clearRect(0,0,c.clientWidth,c.clientHeight);
  }
  function drawStrobe(cents){
    if (!sctx) return;
    const c = els.strobe;
    const w = c.clientWidth, h = c.clientHeight;
    sctx.clearRect(0,0,w,h);
    const speed = (cents * 0.9) / (1 + 0.06 * Math.abs(cents));
    const barW = 10;
    const num = Math.ceil(w / barW) + 2;
    const t = performance.now() * 0.03;
    const offset = (t * speed) % barW;
    for (let i=-1; i<num; i++){
      const x = Math.floor(i*barW + offset);
      sctx.globalAlpha = 0.9;
      sctx.fillStyle = '#1d2026';
      sctx.fillRect(x, 0, barW*0.6, h);
      sctx.globalAlpha = 1;
    }
    sctx.fillStyle = '#2b2f37';
    sctx.fillRect(w/2 - 1, 0, 2, h);
  }

  // ===== Conversión nota → Hz y helpers =====
  function midiFromNoteName(nam){
    const map = {C:0,'C#':1,'C♯':1,'Db':1,'D♭':1,D:2,'D#':3,'D♯':3,'Eb':3,'E♭':3,E:4,F:5,'F#':6,'F♯':6,'Gb':6,'G♭':6,G:7,'G#':8,'G♯':8,'Ab':8,'A♭':8,A:9,'A#':10,'A♯':10,'Bb':10,'B♭':10,B:11};
    const m = String(nam).trim().match(/^([A-Ga-g][#♯b♭]?)(-?\d)$/);
    if (!m) return 0;
    const nn = m[1].toUpperCase(); const oct = parseInt(m[2],10);
    const semis = map[nn]; if (semis==null) return 0;
    const midi = (oct + 1)*12 + semis;
    return A4() * Math.pow(2, (midi - 69)/12);
  }
  function snapToNearestOctave(freq, target){
    while (freq > target * Math.SQRT2) freq /= 2;
    while (freq < target / Math.SQRT2) freq *= 2;
    const up = freq*2, dn = freq/2;
    return [freq, up, dn].reduce((best, f)=> Math.abs(f-target) < Math.abs(best-target) ? f : best, freq);
  }

  // ===== Eventos y persistencia =====
  function bind(){
    // mic on/off
    els.micToggle.addEventListener('click', async () => {
      if (state.running) { await stop(); } else { await start(); }
    });
    els.retryBtn.addEventListener('click', () => start());

    // vista
    els.viewNeedle.addEventListener('click', () => setView('needle'));
    els.viewStrobe.addEventListener('click', () => setView('strobe'));

    // modos
    els.tags.forEach(b=> b.addEventListener('click', () => setMode(b.dataset.mode)));

    // strings se crean dinámicamente → manejado en renderStringsForMode

    // A4 ajustes (al fondo)
    els.a4Range.addEventListener('input', e => setA4(e.target.value));
    els.a4Number.addEventListener('input', e => setA4(e.target.value));

    // toggles
    els.autoResume.addEventListener('change', e => {
      state.autoResume = e.target.checked;
      localStorage.setItem('autoResume', JSON.stringify(state.autoResume));
    });
    els.keepAwake.addEventListener('change', async e => {
      // conmutador ♯/♭
    });
    if (els.useFlats){
      els.useFlats.checked = state.useFlats;
      els.useFlats.addEventListener('change', e => {
        state.useFlats = e.target.checked;
        localStorage.setItem('useFlats', String(state.useFlats));
    // notch 50/60
    if (els.notch50) {
      els.notch50.checked = !!state.notch50;
      els.notch50.addEventListener('change', e => {
        state.notch50 = e.target.checked;
        localStorage.setItem('notch50', JSON.stringify(state.notch50));
        rebuildChain();
      });
    }
    // haptics
    if (els.haptics) {
      els.haptics.checked = !!state.haptics;
      els.haptics.addEventListener('change', e => {
        state.haptics = e.target.checked;
        localStorage.setItem('haptics', JSON.stringify(state.haptics));
      });
    }
    // mic selector
    if (els.micSelect) {
      populateMicSelect();
      els.micSelect.addEventListener('change', async e => {
        state.preferredDeviceId = e.target.value || '';
        localStorage.setItem('micDeviceId', state.preferredDeviceId);
        await restart();
      });
    }

      });
    }

    els.keepAwake.addEventListener('change', async e => {
      state.keepAwake = e.target.checked;
      localStorage.setItem('keepAwake', JSON.stringify(state.keepAwake));
      if (state.keepAwake && state.running) await acquireWakeLock();
      else await releaseWakeLock();
    });

    // visibilidad / lifecycle: auto-resume
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible'){
        if (state.keepAwake && state.running) acquireWakeLock().catch(()=>{});
        if (state.autoResume && state.ctx?.state !== 'running') {
          try { await state.ctx.resume(); } catch(e){}
          // si stream cayó, volver a empezar
          if (!state.stream || !state.stream.active) start().catch(()=>{});
        }
      }
    });
    window.addEventListener('pageshow', () => {
      if (state.autoResume && state.running) start().catch(()=>{});
    });

    // iOS/WebKit: tocar para resumir
    window.addEventListener('touchstart', () => {
      if (state.autoResume && state.ctx && state.ctx.state !== 'running'){
        state.ctx.resume().catch(()=>{});
      }
    }, {passive:true});

    // responsive estrobo
    window.addEventListener('resize', () => { if (state.viewMode === 'strobe') setupStrobeCanvas();
  setupScaleSVG(); });

    // inicializaciones
    setA4(state.A4);
    els.autoResume.checked = state.autoResume;
    els.keepAwake.checked = state.keepAwake;
    setView(state.viewMode);
    setMode(state.mode);
    if (state.targetStringNote) setTargetString(state.targetStringNote);

    // Autostart: si el usuario pulsa rápidamente, ya está listo; si quieres que arranque solo, descomenta:
    // start();
  }

function setupScaleSVG(){
  const root = document.querySelector('.afinador-root');
  if (!root) return;
  const svg = root.querySelector('.scale-svg');
  if (!svg) return;
  const arcs = svg.querySelector('.arcs');
  const ticks = svg.querySelector('.ticks-svg');
  arcs.innerHTML = ''; ticks.innerHTML = '';

  const cx = 100, cy = 105, R = 90;
  const ang = (deg)=> (deg-90) * Math.PI/180; // mantiene 0° arriba

  function arcPath(a1, a2){
    const x1 = cx + R * Math.cos(ang(a1));
    const y1 = cy + R * Math.sin(ang(a1));
    const x2 = cx + R * Math.cos(ang(a2));
    const y2 = cy + R * Math.sin(ang(a2));
    const large = (Math.abs(a2-a1) > 180) ? 1 : 0;
    const sweep = a2 > a1 ? 1 : 0;
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${R} ${R} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  function addArc(a1, a2, cls){
    const p = document.createElementNS('http://www.w3.org/2000/svg','path');
    p.setAttribute('class', `arc ${cls}`);
    p.setAttribute('d', arcPath(a1, a2));
    arcs.appendChild(p);
  }

  // Mapear cents [-50,50] → ángulos [-60,60]
  const c2a = (c)=> (c*60/50);

  // Rojo/ámbar/verde
  addArc(c2a(-60), c2a(-15), 'red');
  addArc(c2a(-15), c2a(-5),  'amber');
  addArc(c2a(-5),  c2a(5),   'green');
  addArc(c2a(5),   c2a(15),  'amber');
  addArc(c2a(15),  c2a(60),  'red');

  // Ticks
  for (let c=-50; c<=50; c+=5){
    const a = c2a(c);
    const isZero = (c===0);
    const isMajor = (c%10===0);
    const len = isZero ? 14 : (isMajor ? 10 : 6);
    const x1 = cx + (R - len) * Math.cos(ang(a));
    const y1 = cy + (R - len) * Math.sin(ang(a));
    const x2 = cx + (R) * Math.cos(ang(a));
    const y2 = cy + (R) * Math.sin(ang(a));
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', x1.toFixed(2));
    line.setAttribute('y1', y1.toFixed(2));
    line.setAttribute('x2', x2.toFixed(2));
    line.setAttribute('y2', y2.toFixed(2));
    line.setAttribute('class', `tick${isZero?' zero':''}${isMajor?' major':''}`);
    ticks.appendChild(line);
  }
}

// ===== Arranque =====
  bind();
  setupStrobeCanvas();
  setupScaleSVG();
  setStatus('Listo');

  // Exponer API mínima para el ciclo de vida del modal
  try { window.AFINADOR = { start, stop, destroy: ()=>{ try{stop();}catch(e){} } }; } catch(e) {}
})();
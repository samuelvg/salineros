// src/features/setlist.js
import { APIService } from '../services/apiService.js';
import { AdminMode } from '../core/AdminMode.js';
import { appEvents } from '../core/EventSystem.js';
import { trapFocus } from '../utils/focusTrap.js';
// Registrar tipo de evento para evitar "Evento no registrado"
try { if (appEvents && appEvents.registerEventType) appEvents.registerEventType('setlist:saved', { eventId:'string', items:'array', published:'boolean', event:'object' }); } catch(e) {}


// --- Base API URL (compatible con ES2018) ---
function resolveApiBase(){
  try {
    if (APIService && typeof APIService.baseUrl === 'function'){
      var b = APIService.baseUrl(); if (b) return b.replace(/\/?$/, '/') ;
    }
  } catch(e){}
  try {
    if (APIService && APIService.apiBaseUrl){
      var b2 = String(APIService.apiBaseUrl); return b2.replace(/\/?$/, '/');
    }
  } catch(e){}
  try {
    var u = new URL('./api/', document.baseURI);
    return u.href;
  } catch(e){}
  return '/intranet5/api/';
}
var API_BASE = resolveApiBase();

function getEventKey(event){
  try {
    if (event && event.id) return event.id;
    if (event && event._def && event._def.publicId) return event._def.publicId;
    if (event && event._def && event._def.defId) return event._def.defId;
    if (event && event.extendedProps && event.extendedProps.eventId) return event.extendedProps.eventId;
    if (event && event.title) return event.title;
  } catch(e){}
  return String(event || '');
}

function _jsonHeaders(){
  var h = { 'Content-Type':'application/json', 'X-Requested-With':'XMLHttpRequest' };
  try {
    var k = sessionStorage.getItem('X_API_KEY') || sessionStorage.getItem('X-API-KEY');
    if (k) h['X-API-KEY'] = k;
  } catch(e){}
  return h;
}

// === API ===
export async function fetchSetlist(eventKey){
  var url = API_BASE.replace(/\/+$/, '/') + 'setlists/index.php?event_key=' + encodeURIComponent(eventKey);
  var r = await fetch(url, { method:'GET', credentials:'include', headers:{ 'X-Requested-With':'XMLHttpRequest' } });
  if (!r.ok) throw new Error('Error cargando setlist');
  return await r.json();
}

export async function saveSetlistJSON(payload){
  var url = API_BASE.replace(/\/+$/, '/') + 'setlists/save.php';
  var r = await fetch(url, {
    method:'POST',
    credentials:'include',
    headers: _jsonHeaders(),
    body: JSON.stringify(payload || {})
  });
  if (!r.ok) {
    var txt = ''; try { txt = await r.text(); } catch(e){}
    throw new Error('Error guardando setlist ('+r.status+'): '+txt);
  }
  var data = null; try { data = await r.json(); } catch(e){ data = { ok: r.ok }; }
  if (data && data.ok === false) throw new Error('Server dijo NOT OK');
  return true;
}

// === UI Editor ===
export async function fetchAllSongs(){
  try {
    var url = API_BASE.replace(/\/+$/, '/') + 'songs/index.php';
    var r = await fetch(url, { method:'GET', credentials:'include', headers:{ 'X-Requested-With':'XMLHttpRequest' } });
    var data = await r.json();
    if (Array.isArray(data)) return data;
  } catch(e){}
  try {
    var all = (window.APP && window.APP.songManager && typeof window.APP.songManager.getAllSongs === 'function')
      ? window.APP.songManager.getAllSongs() : [];
    if (Array.isArray(all)) return all;
  } catch(e){}
  return [];
}

export function openSetlistEditor(event, allSongs){
  var overlay = document.createElement('div');
  overlay.className = 'modal show';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  var content = document.createElement('div');
  content.className = 'modal-content';
  var closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.setAttribute('aria-label','Cerrar editor');
  content.appendChild(closeBtn);

  var titleEl = document.createElement('h2');
  titleEl.textContent = 'Editar repertorio — ' + (event && event.title ? event.title : '');
  titleEl.style.margin = '16px';
  content.appendChild(titleEl);

  var search = document.createElement('input');
  // --- Toolbar sticky (buscar, publicar, guardar) ---
  var toolbar = document.createElement('div');
  toolbar.className = 'modal-toolbar';
  toolbar.setAttribute('role','toolbar');
  content.appendChild(toolbar);

  var search = document.createElement('input');
  search.type = 'search';
  search.style.color = '#000';
  search.style.backgroundColor = '#fff';
  search.style.caretColor = '#000';
  search.placeholder = 'Buscar canción...';
  search.style.margin = '0 16px 8px';
  search.style.width = 'calc(100% - 32px)';
  content.appendChild(search);

  var listWrap = document.createElement('div');
  listWrap.style.display = 'grid';
  listWrap.style.gridTemplateColumns = '1fr auto';
  listWrap.style.gap = '6px 8px';
  listWrap.style.padding = '8px 16px';
  listWrap.style.maxHeight = '40vh';
  listWrap.style.overflow = 'auto';

  var selectedWrap = document.createElement('div');
  selectedWrap.style.borderTop = '1px solid rgba(255,255,255,0.1)';
  selectedWrap.style.padding = '8px 16px';
  var selectedTitle = document.createElement('h3');
  selectedTitle.textContent = 'Orden del repertorio';
  selectedWrap.appendChild(selectedTitle);
  var selectedList = document.createElement('ol');
  selectedList.className = 'setlist-list';
  selectedWrap.appendChild(selectedList);
  // Prefill with current setlist if available via data attribute on event
  try{
    var exists = event && event.extendedProps && event.extendedProps.setlistItems;
    if (Array.isArray(exists)){
      exists.forEach(function(it){ addSelected(it); });
    }
  }catch(e){}


  var publishRow = document.createElement('div');
  publishRow.style.display = 'flex';
  publishRow.style.gap = '8px';
  publishRow.style.padding = '8px 16px 16px';
  var publishChk = document.createElement('input');
  publishChk.type = 'checkbox';
  var publishLbl = document.createElement('label');
  publishLbl.textContent = 'Publicar (visible para todos)';
  publishRow.appendChild(publishChk);
  publishRow.appendChild(publishLbl);

  var saveBtn = document.createElement('button');
  saveBtn.textContent = 'Guardar';
  saveBtn.className = 'btn-action btn-edit';

  content.appendChild(listWrap);
  content.appendChild(selectedWrap);
  content.appendChild(publishRow);
  var actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.appendChild(saveBtn);
  content.appendChild(actions);

  overlay.appendChild(content);
  document.body.appendChild(overlay);
  document.body.classList.add('modal-open');

  function close(){ overlay.remove(); document.body.classList.remove('modal-open'); }

  overlay.addEventListener('click', function(e){ if (e.target === overlay) close(); });
  closeBtn.addEventListener('click', close);

  var songs = (Array.isArray(allSongs) && allSongs.length) ? allSongs.slice() : [];
  function ensureSongs(){
    return (songs.length ? Promise.resolve() : fetchAllSongs().then(function(list){ songs = list || []; }));
  }

  function addSelected(title){
    var li = document.createElement('li');
    li.textContent = title || '';
    li.draggable = true;
    var up = document.createElement('button'); up.textContent = '↑';
    var down = document.createElement('button'); down.textContent = '↓';
    var del = document.createElement('button'); del.textContent = '✕';
    up.addEventListener('click', function(){ if (li.previousElementSibling) selectedList.insertBefore(li, li.previousElementSibling); });
    down.addEventListener('click', function(){ if (li.nextElementSibling) selectedList.insertBefore(li.nextElementSibling, li); });
    del.addEventListener('click', function(){ li.remove(); });
    var btns = document.createElement('span'); btns.style.float='right'; btns.style.display='inline-flex'; btns.style.gap='4px';
    btns.appendChild(up); btns.appendChild(down); btns.appendChild(del);
    li.appendChild(btns);
    selectedList.appendChild(li);
  }

   function _norm(s){
    try{
      let t = String(s || '');
      t = t.normalize('NFD');
      t = t.replace(/n\u0303/g, 'ñ').replace(/N\u0303/g, 'Ñ'); // preserva ñ/Ñ
      t = t.replace(/[\u0300-\u036f]/g, '');
      return t.toLowerCase();
    }catch(e){
      return String(s || '').toLowerCase();
    }
  }
  function renderCandidates(filter){
    listWrap.innerHTML = '';
    var termStr = _norm(filter || '');
    var terms = termStr.split(/\s+/).filter(Boolean);
    songs
      .filter(function(c){
        if (terms.length === 0) return true;
        var titulo = _norm(c && (c.titulo || c.title));
        var letra  = _norm(c && (c.letra || c.contenido || c.cuerpo || c.html));
        var tags   = (c && c.tags) ? (c.tags.map ? c.tags.map(_norm).join(' ') : _norm(c.tags)) : _norm(c && c.etiquetas);
        var haystack = [titulo, letra, tags].join(' ');
        return terms.every(function(t){ return haystack.indexOf(t) !== -1; });
      })
      .slice(0, 200)
      .forEach(function(c){
        var a = document.createElement('div');
        a.textContent = (c && c.titulo) ? c.titulo : '(sin título)';
        var b = document.createElement('button');
        b.textContent = 'Añadir';
        b.addEventListener('click', function(){ addSelected({ id: c && c.id ? c.id : '', titulo: (c && c.titulo) ? c.titulo : '' }); });
        listWrap.appendChild(a);
        listWrap.appendChild(b);
      });
  }

  // Drag & Drop en la lista seleccionada
  selectedList.addEventListener('dragstart', function(e){
    if (e.target && e.target.tagName === 'LI') e.target.classList.add('dragging');
  });
  selectedList.addEventListener('dragend', function(e){
    if (e.target && e.target.tagName === 'LI') e.target.classList.remove('dragging');
  });
  selectedList.addEventListener('dragover', function(e){
    e.preventDefault();
    var dragging = selectedList.querySelector('li.dragging');
    if (!dragging) return;
    var items = Array.prototype.slice.call(selectedList.querySelectorAll('li:not(.dragging)'));
    var after = null;
    for (var i=0;i<items.length;i++){
      var el = items[i];
      var box = el.getBoundingClientRect();
      if (e.clientY < box.top + box.height/2){ after = el; break; }
    }
    if (after) selectedList.insertBefore(dragging, after);
    else selectedList.appendChild(dragging);
  });

  ensureSongs().then(function(){ renderCandidates(''); });
  search.addEventListener('input', function(){ renderCandidates(search.value || ''); });

  function inferEventDate(evt){
    try{
      var d = evt && (evt.start || (evt._instance && evt._instance.range && evt._instance.range.start));
      if (!d) return '';
      var iso = (d instanceof Date) ? d.toISOString() : String(d);
      return iso;
    }catch(e){ return ''; }
  }

  saveBtn.addEventListener('click', async function(){
    var items = Array.prototype.slice.call(selectedList.querySelectorAll('li'))
      .map(function(li){ var t = li.textContent.replace(/[↑↓✕]/g,'').trim(); var id = li.dataset.id || ''; return id ? { id: id, titulo: t } : t; });
    var published = !!publishChk.checked;
    var payload = {
      event_key: getEventKey(event),
      title: (event && event.title) ? event.title : '',
      event_date: inferEventDate(event),
      items: items,
      published: published
    };
    try {
      await saveSetlistJSON(payload);
      try { appEvents.emit && appEvents.emit('setlist:saved', { event: event, items: items, published: published }); } catch(e) {}
try { appEvents.dispatchEvent && appEvents.dispatchEvent(new CustomEvent('setlist:saved', { detail: { event: event, items: items, published: published } })); } catch(e) {}
      close();
    } catch (e) {
      alert('No se pudo guardar el repertorio.');
    }
  });

  // --- Cierre por overlay y tecla ESC + focus trap ---
  // Cerrar al pinchar fuera del contenido
  overlay.addEventListener('mousedown', function(ev){
    if (ev.target === overlay) doClose();
  });
  // Cerrar por ESC
  function onKey(ev){
    if (ev.key === 'Escape') doClose();
  }
  document.addEventListener('keydown', onKey);
  // Focus trap
  var releaseTrap = trapFocus ? trapFocus(content) : null;
  function doClose(){
    try { releaseTrap && releaseTrap(); } catch(e){}
    document.body.classList.remove('modal-open');
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  }
  closeBtn.addEventListener('click', doClose);

}

export function renderSetlistInEvent(event, container){
  var root = document.createElement('div');
  root.className = 'event-setlist';
  var head = document.createElement('div');
  head.style.display = 'flex';
  head.style.justifyContent = 'space-between';
  head.style.alignItems = 'center';

  var h = document.createElement('h3');
  h.textContent = 'Repertorio';
  head.appendChild(h);

  if (AdminMode.isEnabled()){
    var edit = document.createElement('button');
    edit.textContent = 'Editar';
    edit.className = 'btn-action btn-edit';
    edit.addEventListener('click', async function(){
      var all = (window.APP && window.APP.songManager && typeof window.APP.songManager.getAllSongs === 'function')
        ? window.APP.songManager.getAllSongs() : [];
      if (!Array.isArray(all) || !all.length) {
        all = await fetchAllSongs();
      }
      openSetlistEditor(event, all);
    });
    head.appendChild(edit);
  }

  root.appendChild(head);

  var list = document.createElement('ol');
  list.className = 'setlist-list';
  root.appendChild(list);

  fetchSetlist(getEventKey(event))
    .then(function(data){
      list.innerHTML = '';
      if (data && data.published && Object.prototype.toString.call(data.items) === '[object Array]' && data.items.length){
        for (var i=0;i<data.items.length;i++){
          var title = data.items[i];
          var li = document.createElement('li'); li.textContent = title; list.appendChild(li);
        }
      } else {
        var p = document.createElement('p');
        p.textContent = AdminMode.isEnabled() ? 'No hay repertorio publicado. Pulsa “Editar”.' : 'El director aún no ha publicado el repertorio.';
        root.appendChild(p);
      }
    })
    .catch(function(){
      var p = document.createElement('p'); p.textContent = 'No se pudo cargar el repertorio.';
      root.appendChild(p);
    });

  container.appendChild(root);
}

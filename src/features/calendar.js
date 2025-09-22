// ============================================
// Archivo: /src/features/calendar.js
// Lógica del calendario aislada del núcleo.
// ============================================

import notificacionService from "../services/notificacionService.js";
import { getEnvironmentConfig } from "../config/AppConfig.js";
import { appEvents } from "../core/EventSystem.js";
import { trapFocus } from "../utils/focusTrap.js";
import { fetchSetlist, saveSetlistJSON, fetchAllSongs } from "./setlist.js";

function formatDateInTZ(d) {
  try {
    const cfg = getEnvironmentConfig?.();
    const tz =
      (cfg && cfg.calendar && cfg.calendar.timeZone) || "Atlantic/Canary";
    return new Intl.DateTimeFormat("es-ES", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: tz,
    }).format(d);
  } catch (e) {
    return d.toLocaleString("es-ES", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}
let releaseCalendarFocus = null;

function getEventKey(event) {
  const startISO = event.start ? new Date(event.start).toISOString() : "";
  return `${event.title || ""}|${startISO}`;
}
async function fetchJSON(url, opts = {}) {
  const r = await fetch(url, { credentials: "include", ...opts });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return await r.json();
}
function createSetlistSection(container, event) {
  let sec = container.querySelector(".event-repertorio");
  if (!sec) {
    sec = document.createElement("section");
    sec.className = "event-repertorio";
    container.appendChild(sec);
  }
  sec.innerHTML = `<h3>Repertorio</h3><div class="repertorio-view"></div>`;
  return sec;
}
async function loadSetlistUI(m, event) {
  const body = m.querySelector(".modal-body");
  const sec = createSetlistSection(body, event);
  const rawKey = getEventKey(event);
  const ek = encodeURIComponent(rawKey);
  let data = null;
  try {
    data = await fetchJSON(`api/setlists/index.php?event_key=${ek}`);
  } catch {
    data = null;
  }
  const isAdmin =
    document.documentElement.classList.contains("admin-on") || false;
  const view = sec.querySelector(".repertorio-view");
  const set = (data?.setlist ?? data?.repertorio) || null;
  if (!set || !Array.isArray(set.items) || set.items.length === 0) {
    view.innerHTML = `<div class="muted">${
      document.documentElement.classList.contains("admin-on") || false
        ? 'Sin repertorio. Pulsa "Editar" para crear uno.'
        : "Aún no publicado."
    }</div>`;
  } else if (
    !(document.documentElement.classList.contains("admin-on") || false) &&
    !set.published
  ) {
    view.innerHTML = `<div class="muted">Aún no publicado.</div>`;
  } else {
    const ul = document.createElement("ol");
    ul.className = "repertorio-ol";
    set.items.forEach((it, idx) => {
      const li = document.createElement("li");
      const id = typeof it === "object" && it.id ? it.id : "";
      const title =
        typeof it === "object" && it.titulo
          ? it.titulo
          : typeof it === "string"
          ? it
          : "";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "setlist-link";
      btn.textContent = title || "(Sin título)";
      if (id) btn.dataset.id = id;
      btn.addEventListener("click", () => {
        if (id) {
          try {
            appEvents.emit?.("ui:song:open", { id });
          } catch {}
        }
      });
      li.appendChild(btn);
      ul.appendChild(li);
    });
    view.innerHTML = "";
    view.appendChild(ul);

    // Bloque compartir por WhatsApp / copiar
    const shareWrap = document.createElement("div");
    shareWrap.className = "setlist-share-actions";
    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.className = "secondary";
    shareBtn.textContent = "Compartir por WhatsApp";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.textContent = "Copiar repertorio";
    shareWrap.appendChild(shareBtn);
    shareWrap.appendChild(copyBtn);
    view.appendChild(shareWrap);

    function buildSetlistText(evt, set) {
      const title = evt.title || "Repertorio";
      const date = evt.start ? evt.start.toLocaleDateString("es-ES") : "";
      const header = date ? `${title} — ${date}` : title;
      const items = (set.items || [])
        .map((it, i) => {
          const t =
            typeof it === "object" && it.titulo
              ? it.titulo
              : typeof it === "string"
              ? it
              : "";
          return `${i + 1}. ${t}`.trim();
        })
        .filter(Boolean);
      return [header, "".padEnd(header.length, "-"), ...items].join("\n");
    }

    shareBtn.addEventListener("click", () => {
      try {
        const txt = buildSetlistText(event, set);
        const u = "https://wa.me/?text=" + encodeURIComponent(txt);
        window.open(u, "_blank", "noopener,noreferrer");
      } catch (e) {
        console.warn("share whatsapp failed", e);
      }
    });
    copyBtn.addEventListener("click", async () => {
      try {
        const txt = buildSetlistText(event, set);
        await navigator.clipboard.writeText(txt);
        notificacionService.info("Repertorio copiado al portapapeles");
      } catch (e) {
        console.warn("clipboard failed", e);
        notificacionService.error("No se pudo copiar");
      }
    });
  }
  if (isAdmin) {
    let bar = sec.querySelector(".repertorio-adminbar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "repertorio-adminbar";
      sec.appendChild(bar);
    }
    bar.innerHTML = `<button class="btn-action btn-edit">Editar repertorio</button>`;
    bar.querySelector(".btn-action.btn-edit").onclick = () =>
      openSetlistEditor(event);
  }
}

// FullCalendar (Skypack)
import { Calendar } from "https://cdn.skypack.dev/@fullcalendar/core@6.1.8";
import dayGridPlugin from "https://cdn.skypack.dev/@fullcalendar/daygrid@6.1.8";
import icalendarPlugin from "https://cdn.skypack.dev/@fullcalendar/icalendar@6.1.8";

let calendar = null;

function getIcsUrl() {
  // 1) Prioriza AppConfig si define calendar.icsUrl
  try {
    const cfg = getEnvironmentConfig?.();
    if (cfg?.calendar?.icsUrl) return cfg.calendar.icsUrl;
  } catch (e) {
    /* noop */
  }

  // 2) Meta tag en el HTML
  const meta = document.querySelector('meta[name="calendar-ics"]');
  if (meta?.content) return meta.content;

  // 3) Fallback: ICS estático dentro de assets
  const basePath = window.location.pathname.replace(/\/?[^/]*$/, "/");
  return `${basePath}assets/calendar.ics`;
}

export function isCalendarOpen() {
  const modal = document.getElementById("calendar-modal");
  return !!(modal && modal.classList.contains("show"));
}

export function openCalendarModal() {
  const modal = document.getElementById("calendar-modal");
  const calendarEl = document.getElementById("fullcalendar");

  if (!modal || !calendarEl) {
    console.warn("No se encontró el modal o el contenedor del calendario.");
    return;
  }

  // Mostrar modal
  modal.classList.remove("hidden");
  modal.classList.add("show");
  releaseCalendarFocus = trapFocus(modal);
  document.body.classList.add("modal-open");
  try {
    appEvents.emit?.("modal:opened", { modal: "calendar" });
  } catch {}

  // Crear instancia la primera vez
  const baseToolbar = { left: "prev,next today", center: "title", right: "" };
    const adminToolbar = {
      left: "prev,next today forceRefresh",
      center: "title",
      right: "",
    };
    const computeHeaderToolbar = () =>
      document.documentElement.classList.contains("admin-on")
        ? adminToolbar
        : baseToolbar;
  
  if (!calendar) {
    calendar = new Calendar(calendarEl, {
      plugins: [dayGridPlugin, icalendarPlugin],
      initialView: "dayGridMonth",
      firstDay: 1,
      locale: "es",
      timeZone: "Atlantic/Canary",
      height: "100%",
      expandRows: true,
      dayMaxEvents: 3,
      eventDisplay: "block",
      displayEventTime: true,
      eventTimeFormat: { hour: "2-digit", minute: "2-digit", meridiem: false },
      customButtons: {
        forceRefresh: {
          text: "↻",
          click: async () => {
            try {
              const url = `api/calendar.php?nocache=1&ts=${Date.now()}`;
              const res = await fetch(url, {
                credentials: "include",
                headers: { "X-Requested-With": "XMLHttpRequest" },
              });
              if (!res.ok) throw new Error("HTTP " + res.status);
              // Re-bust FullCalendar event source to evitar caché
              try {
                const srcs = calendar ? calendar.getEventSources() : [];
                srcs.forEach((s) => s.remove());
                const bust = Date.now();
                calendar.addEventSource({
                  url: `${getIcsUrl()}?bust=${bust}`,
                  format: "ics",
                  method: "GET",
                  failure: (error) => {
                    console.error("Error recargando ICS:", error);
                    notificacionService?.toast?.(
                      "No se pudo recargar el calendario",
                      { type: "warning" }
                    );
                  },
                });
                calendar.refetchEvents();
              } catch (e) {
                console.warn("No se pudo refrescar el calendario", e);
              }
              try {
                notificacionService?.exito(
                  "Calendario",
                  "Actualizado desde Google"
                );
              } catch {}
            } catch (e) {
              try {
                notificacionService?.error(
                  "Calendario",
                  "No se pudo actualizar"
                );
              } catch {
                alert("Error actualizando calendario");
              }
            }
          },
        },
      },
      headerToolbar: computeHeaderToolbar(),
      eventSources: [
        {
          url: getIcsUrl(),
          format: "ics",
          method: "GET",
          failure: (error) => {
            console.error("Error cargando ICS:", error);
            notificacionService?.toast?.("No se pudo cargar el calendario", {
              type: "warning",
            });
          },
        },
      ],
      // === Render personalizado (hora en línea superior, título debajo) ===
      eventContent(arg) {
        if (!/^dayGrid/.test(arg.view.type)) return; // limitamos a dayGrid

        const timeText = arg.timeText || "";
        const titleText = arg.event.title || "";

        const timeEl = document.createElement("div");
        timeEl.className = "ls-event-time";
        timeEl.textContent = timeText;

        const titleEl = document.createElement("div");
        titleEl.className = "ls-event-title";
        titleEl.textContent = titleText;
        titleEl.title = titleText;

        return { domNodes: timeText ? [timeEl, titleEl] : [titleEl] };
      },
      eventDidMount(info) {
        const dayCell = info.el.closest(".fc-daygrid-day");
        if (dayCell) dayCell.classList.add("has-events");

        // Tooltip accesible con rango horario
        const { title } = info.event;
        const start = info.event.start;
        const end = info.event.end;
        const opts = { hour: "2-digit", minute: "2-digit" };
        const rango = start
          ? start.toLocaleTimeString("es-ES", opts) +
            (end ? " - " + end.toLocaleTimeString("es-ES", opts) : "")
          : "";
        info.el.title = rango ? `${title}\n${rango}` : title;
      },
      eventClick(arg) {
        arg.jsEvent?.preventDefault();
        openEventDetailModal(arg.event);
      },
    });
  }

  // Render en el siguiente frame para asegurar tamaños del modal
  requestAnimationFrame(() => {
    try {
      calendar.render();
    } catch (e) {
      console.warn("Calendar render falló:", e);
    }

    // Asegura que la toolbar coincide con el estado actual (admin o no)
    try {
      calendar.setOption("headerToolbar", computeHeaderToolbar());
    } catch {}

    // Ajusta tamaños tras cambios en la toolbar/título
    try {
      calendar.updateSize();
    } catch {}
  });

  // --- Enganche para que el botón "↻" aparezca/desaparezca al cambiar admin ---
  function updateToolbarForAdmin() {
    if (!calendar) return;
    // Recalcula la toolbar según el estado de <html class="admin-on">
    calendar.setOption("headerToolbar", computeHeaderToolbar());
    try {
      calendar.updateSize();
    } catch {}
  }

  // Si tu app emite un evento al cambiar admin (ideal)
  try {
    appEvents?.on?.("admin:changed", ({ enabled }) => updateToolbarForAdmin());
  } catch {}

  // Fallback universal: observar cambios de clase en <html>
  try {
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "attributes" && m.attributeName === "class") {
          updateToolbarForAdmin();
          break;
        }
      }
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
  } catch {}

  // Ajuste tras transición del modal
  const onTransitionEnd = (evt) => {
    if (evt && evt.target !== modal) return;
    try {
      calendar.updateSize();
    } catch {}
    modal.removeEventListener("transitionend", onTransitionEnd);
  };
  modal.addEventListener("transitionend", onTransitionEnd, { once: true });

  // Fallback por si no hay transición
  setTimeout(() => {
    try {
      calendar.updateSize();
    } catch {}
  }, 150);
}

export function closeCalendarModal() {
  const modal = document.getElementById("calendar-modal");
  if (!modal) return;
  if (releaseCalendarFocus) {
    try {
      releaseCalendarFocus();
    } catch (e) {}
    releaseCalendarFocus = null;
  }
  modal.classList.remove("show");
  modal.classList.add("hidden");
  document.body.classList.remove("modal-open");
  try {
    appEvents.emit?.("modal:closed", { modal: "calendar" });
  } catch {}
}

export function updateCalendarSize() {
  if (!calendar) return;
  try {
    calendar.updateSize();
  } catch {}
}

// === Event Detail Modal (reusable para clics en eventos) ===
function ensureEventDetailModal() {
  let m = document.getElementById("event-detail-modal");
  if (m) return m;
  m = document.createElement("div");
  m.id = "event-detail-modal";
  m.className = "modal hidden";
  m.innerHTML = `
    <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="event-detail-title">
      <button class="modal-close" aria-label="Cerrar">×</button>
      <header class="event-header">
        <h2 id="event-detail-title" class="modal-title center" tabindex="-1"></h2>
      </header>
      <div class="modal-body event-body">
        <div class="event-meta stack"></div>
        <div class="event-desc prose" style="white-space: pre-wrap;"></div>
        <!-- La sección del setlist se inyecta dinámicamente al final de .event-body -->
      </div>
    </div>`;
  document.body.appendChild(m);
  m.querySelector(".modal-close").addEventListener("click", () =>
    m.classList.add("hidden")
  );
  m.addEventListener("click", (e) => {
    if (e.target === m) m.classList.add("hidden");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && m.classList.contains("show"))
      m.classList.add("hidden");
  });
  return m;
}

function openEventDetailModal(event) {
  const m = ensureEventDetailModal();
  const titleEl = m.querySelector("#event-detail-title");
  const metaEl = m.querySelector(".event-meta");
  const descEl = m.querySelector(".event-desc");
  titleEl.textContent = event.title || "(Sin título)";
  const start = event.start;
  const end = event.end;
  const fFecha = (d) => (d ? formatDateInTZ(d) : "");
  const loc = event.extendedProps?.location || "";
  const url = event.url || "";
  metaEl.innerHTML = `
    <p><strong>Inicio:</strong> ${fFecha(start)}</p>
    ${end ? `<p><strong>Fin:</strong> ${fFecha(end)}</p>` : ""}
    ${loc ? `<p><strong>Ubicación:</strong> ${loc}</p>` : ""}
    ${
      url
        ? `<p><a href="${url}" target="_blank" rel="noopener">Enlace</a></p>`
        : ""
    }
  `;
  const desc = event.extendedProps?.description || "";
  descEl.textContent = desc;
  try {
    loadSetlistUI(m, event);
  } catch (e) {
    console.warn("Setlist UI error", e);
  }
  m.classList.remove("hidden");
  m.classList.add("show");
}
async function openSetlistEditor(event) {

const up = document.createElement('button');
up.type = 'button';
up.className = 'btn-icon btn-up';     // ← clase
up.textContent = '↑';
up.title = 'Subir';

const dn = document.createElement('button');
dn.type = 'button';
dn.className = 'btn-icon btn-down';   // ← clase
dn.textContent = '↓';
dn.title = 'Bajar';

const rm = document.createElement('button');
rm.type = 'button';
rm.className = 'btn-icon btn-remove'; // ← clase
rm.textContent = '✕';
rm.title = 'Quitar';

  const modal = document.getElementById("event-detail-modal") || ensureEventDetailModal();
  const host = modal.querySelector(".event-repertorio") ||
    (function () {
      const sec = document.createElement("section");
      sec.className = "event-repertorio";
      modal.querySelector(".event-body")?.appendChild(sec);
      return sec;
    })();

  let editor = host.querySelector(".repertorio-editor");
  if (!editor) {
    editor = document.createElement("div");
    editor.className = "repertorio-editor";
    host.appendChild(editor);
  }

  editor.innerHTML = `<div class="editor-row">
    <input type="search" id="set-q" placeholder="Buscar canciones...">
    <button id="set-add" type="button">Añadir seleccionada</button>
    <label style="margin-left:auto;"><input type="checkbox" id="set-pub"> Publicar</label>
    <button id="set-save" class="primary" type="button">Guardar</button>
  </div>
  <div class="editor-content">
    <div class="col col-left"><h4>Canciones</h4><div id="set-catalog" class="catalog"></div></div>
    <div class="col col-right"><h4>Orden del repertorio</h4><ol id="set-items" class="repertorio-ol"></ol></div>
  </div>`;

  const rawKey = getEventKey(event);
  const ek = rawKey;
  const catalog = editor.querySelector("#set-catalog");
  const q = editor.querySelector("#set-q");
  if (q) { q.style.color="#000"; q.style.backgroundColor="#fff"; q.style.caretColor="#000"; };
  const itemsOl = editor.querySelector("#set-items");
  // Drag & Drop reordenación visual
  let dragSrc = null;
  itemsOl.addEventListener("dragstart", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    dragSrc = li;
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
  });
  itemsOl.addEventListener("dragend", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    li.classList.remove("dragging");
    dragSrc = null;
  });
  itemsOl.addEventListener("dragover", (e) => {
    e.preventDefault();
    const after = Array.from(
      itemsOl.querySelectorAll("li:not(.dragging)")
    ).find((el) => {
      const box = el.getBoundingClientRect();
      const offset = e.clientY - box.top - box.height / 2;
      return offset < 0;
    });
    const dragging = itemsOl.querySelector(".dragging");
    if (!dragging) return;
    if (after == null) itemsOl.appendChild(dragging);
    else itemsOl.insertBefore(dragging, after);
  });
  const pubChk = editor.querySelector("#set-pub");

  let songs = [];
  try {
    songs = await fetchAllSongs();
  } catch (e) {
    songs = [];
  }

    // // Normalizador: acento-insensible y case-insensitive, preservando ñ/Ñ
  const norm = (s) => {
    try {
      let t = (s || '').toString();
      t = t.normalize('NFD');
      t = t.replace(/n\u0303/g, 'ñ').replace(/N\u0303/g, 'Ñ'); // preserva ñ
      t = t.replace(/[\u0300-\u036f]/g, '');
      return t.toLowerCase();
    } catch {
      return (s || '').toString().toLowerCase();
    }
  };

  function renderCatalog() {
    const term = norm(q.value);
    catalog.innerHTML = "";
    songs
      .filter((s) => {
        const termStr = norm(q.value || '');
        if (!termStr) return true;
        const terms = termStr.split(/\s+/).filter(Boolean);
        const titulo = norm(s.titulo || s.title || '');
        const contenido = norm(s.letra || s.contenido || s.cuerpo || s.html || '');
        const tags = Array.isArray(s.tags)
          ? s.tags.map(norm).join(' ')
          : norm(s.tags || s.etiquetas || '');
        const haystack = [titulo, contenido, tags].join(' ');
        return terms.every(t => haystack.includes(t));
      })
      .slice(0, 100)
      .forEach((s) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "cat-item";
        b.textContent = s.titulo || "(Sin título)";
        b.dataset.id = s.id;
        b.addEventListener("click", () => selectCatalogItem(s));
        catalog.appendChild(b);
      });
  }

  function selectCatalogItem(s) {
    const li = document.createElement("li");
    li.draggable = true;
    li.textContent = s.titulo || "(Sin título)";
    li.dataset.id = s.id;

    const up = document.createElement("button");
    up.type = "button";
    up.textContent = "↑";
    up.title = "Subir";
    up.addEventListener("click", () => {
      const prev = li.previousElementSibling;
      if (prev) itemsOl.insertBefore(li, prev);
    });

    const dn = document.createElement("button");
    dn.type = "button";
    dn.textContent = "↓";
    dn.title = "Bajar";
    dn.addEventListener("click", () => {
      const next = li.nextElementSibling;
      if (next) itemsOl.insertBefore(next, li);
    });

    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "✕";
    rm.title = "Quitar";
    rm.addEventListener("click", () => li.remove());

    li.appendChild(up);
    li.appendChild(dn);
    li.appendChild(rm);
    itemsOl.appendChild(li);
  }

  // Precarga setlist existente
  let existing = null;
  try {
    const resp = await fetchSetlist(ek);
    existing = (resp && (resp.setlist || resp.data || resp)) || null;
  } catch (e) {
    existing = null;
  }

  function normalizeTitle(it) {
    if (!it) return "";
    if (typeof it === "string") return it;
    if (typeof it === "object" && it.titulo) return String(it.titulo);
    if (typeof it === "object" && it.title) return String(it.title);
    return String(it);
  }

  if (existing) {
    try {
      pubChk.checked = !!existing.published;
    } catch (e) {}
    const items = Array.isArray(existing.items) ? existing.items : [];
    items.forEach((it) => {
      const title = normalizeTitle(it);
      if (!title) return;
      const li = document.createElement("li");
      li.draggable = true;
      li.textContent = title;
      li.dataset.id = typeof it === "object" && it.id ? it.id : "";
      const up = document.createElement("button");
      up.type = "button";
      up.textContent = "↑";
      up.title = "Subir";
      up.addEventListener("click", () => {
        const prev = li.previousElementSibling;
        if (prev) itemsOl.insertBefore(li, prev);
      });
      const dn = document.createElement("button");
      dn.type = "button";
      dn.textContent = "↓";
      dn.title = "Bajar";
      dn.addEventListener("click", () => {
        const next = li.nextElementSibling;
        if (next) itemsOl.insertBefore(next, li);
      });
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "✕";
      rm.title = "Quitar";
      rm.addEventListener("click", () => li.remove());
      li.appendChild(up);
      li.appendChild(dn);
      li.appendChild(rm);
      itemsOl.appendChild(li);
    });
  }

  q.addEventListener("input", renderCatalog);
  renderCatalog();

  editor.querySelector("#set-add").addEventListener("click", () => {
    const first = editor.querySelector("#set-catalog .cat-item");
    if (first) first.click();
  });

  editor.querySelector("#set-save").addEventListener("click", async () => {
    const items = Array.from(itemsOl.children).map((li) => {
      const title = li.firstChild?.textContent || "";
      const id = li.dataset.id || "";
      return id ? { id, titulo: title } : title;
    });
    const start =
      event.start ||
      (event._instance &&
        event._instance.range &&
        event._instance.range.start) ||
      null;
    const event_date = start ? new Date(start).toISOString().slice(0, 10) : "";
    const payload = {
      event_key: rawKey,
      title: event.title || "",
      event_date,
      items,
      published: pubChk.checked,
    };
    try {
      await saveSetlistJSON(payload);
      await loadSetlistUI(document.getElementById("event-detail-modal"), event);
      try {
        notificacionService?.exito("Setlist", "Guardado correctamente");
      } catch (e) {
        alert("Setlist guardado");
      }
    } catch (e) {
      try {
        notificacionService?.error("Setlist", "Error al guardar");
      } catch (e) {
        alert("Error al guardar repertorio");
      }
    }
  });
}

/*
 * ARCHIPIÉLAGO VIVO · AGENDA PÚBLICA
 * Lee public_activities (lo publicado por entidades verificadas) y lo
 * enseña en lista o en calendario, con filtro por isla y tipo. Solo anuncia y
 * enlaza: no hay reservas ni pagos.
 */
import { ics } from './ics.js';
import { followHtml, loadBot, loadNews } from './seguir.js';

const A = window.AVAgenda;
const cfg = window.MAPA_CONFIG;
const root = document.getElementById('agenda');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const imageUrl = (img) => `${cfg.supabaseUrl}/storage/v1/object/public/${cfg.imagesBucket || 'item-images'}/${img.split('/').map(encodeURIComponent).join('/')}`;
const photo = (img, side) => window.AVFotos.src(img, imageUrl(img), side);
const link = (url, text, cls = '') => (/^https?:\/\//i.test(url || '') ? `<a${cls && ` class="${cls}"`} href="${esc(url)}" target="_blank" rel="noopener">${text}</a>` : '');

const today = A.today();
const params = new URLSearchParams(location.search);
// La página se abre en /agenda.html y también en /agenda/canarias/<isla u online>/,
// …/<día>/ y …/<día>/<actividad>/. Si esa dirección aún no está publicada, 404.html la pasa en ?ruta=.
const route = (params.get('ruta') || location.pathname).replace(/^\/agenda\/|\/$/g, '');
const [, place = '', day = '', slug = ''] = route.startsWith('canarias/') ? route.split('/') : [];
const known = (v) => (v === 'online' || (cfg.map.layers || []).some((l) => l.slug === v && v !== 'canarias') ? v : '');
const onDay = !slug && /^\d{4}-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(day)) ? day : '';
const state = {
  isla: (!slug && known(place)) || known(params.get('isla')), tipos: params.getAll('tipo'),
  vista: onDay || params.get('vista') === 'calendario' ? 'calendario' : 'lista',
  month: (onDay || today).slice(0, 7), day: onDay
};
let all = [];

const monthName = (ym) => A.fmt({ month: 'long', year: 'numeric' }).format(A.date(ym + '-01')).replace(/^./, (c) => c.toUpperCase());
const shiftMonth = (ym, n) => { const d = A.date(ym + '-01'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const lastVisible = (a) => (a.open_ended || A.overnight(a) ? a.starts_on : a.ends_on);
const inDay = (a, day) => a.starts_on <= day && lastVisible(a) >= day;
// Lo que es online vale para todas las islas: sale también al elegir una.
const inPlace = (a, v) => !v || (v === 'online' ? a.mode !== 'in_person' : a.mode === 'online' || a.layer === v || a.layer === 'canarias');
const isPast = (a) => a.ends_on < today;
const matches = (a) => inPlace(a, state.isla) && (!state.tipos.length || state.tipos.includes(a.kind));

// ---------- Una actividad ----------
const badges = (a) => `${isPast(a) ? '<span class="ag-done">Ya pasó</span> ' : ''}${A.notice(a) ? `<span class="ag-off is-${A.notice(a)}">${A.NOTICES[A.notice(a)]}</span> ` : ''}`;
const why = (a) => (!A.notice(a) || (!a.notice_text && a.notice !== 'postponed') ? '' : `<p class="ag-why">${esc([a.notice_text, a.notice === 'postponed' && 'Fecha nueva por confirmar.'].filter(Boolean).map((t) => t.replace(/([^.!?…])$/, '$1.')).join(' '))}</p>`);
// Modalidad / isla / municipio y, debajo, la hora.
function whereWhen(a) {
  const time = A.hours(a).replace(/^./, (c) => c.toUpperCase());
  const days = a.open_ended || A.several(a) ? A.when({ ...a, starts_at: null, ends_at: null }) : '';
  return `<div class="ag-where"><p class="ag-place">${[A.MODES[a.mode], ...(a.mode === 'online' ? [] : [a.area, a.locality])].filter(Boolean).map((v) => `<span>${esc(v)}</span>`).join(' / ')}</p>
    ${days ? `<p class="ag-when">${esc(days)}</p>` : ''}${time ? `<p class="ag-when">${esc(time)}</p>` : ''}</div>`;
}
const organizer = (a) => `<p class="ag-meta">Organiza ${a.item_id ? `<a href="/map/?item=${encodeURIComponent(a.item_id)}">${esc(a.item_name)}</a>` : esc(a.item_name)} · ${esc([A.cost(a), a.kind, a.topic].filter(Boolean).join(' · '))}</p>${a.item_id ? '' : `<p class="ag-meta ag-byteam">${esc(A.note(a))}</p>`}`;
const address = (a) => (a.mode === 'online' || !a.address ? '' : `<p>${esc(a.address)} · ${link(A.mapUrl(a), 'Ver dónde es')}</p>`);
const joining = (a) => (a.call_link === 'later' && !isPast(a) ? '<p class="ag-meta">El enlace de videoconferencia se da al apuntarse.</p>' : '');
const contact = (a) => (a.contact ? `<p>Contacto: ${A.contactHtml(a.contact)}</p>` : '');
const mainLinks = (a) => (a.cancelled ? '' : link(A.outside(a, a.url), 'Información o inscripción', 'ag-main') + (isPast(a) ? '' : link(A.outside(a, a.join_url), 'Entrar en la videoconferencia')));

const ZOOM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>';
// Se pulsa en cualquier parte; con el teclado, en «Ver ficha completa».
// Sin imagen propia, el logo de quien organiza; si tampoco hay, la fila va sin hueco.
function card(a) {
  const first = a.starts_on;
  const img = a.img || a.item_img;
  return `<article class="ag-card${A.notice(a) ? ` is-${A.notice(a)}` : ''}${isPast(a) ? ' is-past' : ''}" id="actividad-${a.id}" data-card="${a.id}" tabindex="-1">
    <p class="ag-day" aria-hidden="true"><span>${esc(A.fmt({ weekday: 'short' }).format(A.date(first)))}</span><strong>${A.date(first).getUTCDate()}</strong><span>${esc(A.fmt({ month: 'short' }).format(A.date(first)))}</span></p>
    ${whereWhen(a)}
    ${img ? `<div class="ag-img${a.img ? '' : ' is-logo'}"><img ${photo(img, 640)} alt="" loading="lazy">${A.band(a)}${ZOOM}</div>` : ''}
    <div class="ag-body">
      <h3>${badges(a)}<span class="ag-title">${esc(a.title)}</span></h3>
      ${why(a)}${organizer(a)}${address(a)}
      ${a.description ? `<p class="ag-text">${esc(a.description.replace(/\s+/g, ' '))}</p>` : ''}
      ${joining(a)}${contact(a)}
      <p class="ag-links"><button type="button" class="ag-open" data-open="${a.id}" aria-haspopup="dialog" aria-label="Ver ficha completa: ${esc(a.title)}">Ver ficha completa</button>${mainLinks(a)}</p>
    </div></article>`;
}

// ---------- Ampliada ----------
const dialog = document.createElement('dialog');
dialog.className = 'ag-dialog';
dialog.setAttribute('aria-labelledby', 'ag-dialog-title');
document.body.append(dialog);

function openCard(a) {
  dialog.innerHTML = `<div class="ag-full${A.notice(a) ? ` is-${A.notice(a)}` : ''}">
    <button type="button" class="ag-close" data-close aria-label="Cerrar">×</button>
    ${a.img ? `<div class="ag-poster"><img ${photo(a.img, 1200)} alt="Cartel o imagen de ${esc(a.title)}">${A.band(a)}</div>` : ''}
    <div class="ag-body">
      <h2 id="ag-dialog-title">${badges(a)}<span class="ag-title">${esc(a.title)}</span></h2>
      <p class="ag-when">${esc(A.when(a))}</p>${why(a)}
      <p>${esc([A.MODES[a.mode], a.mode === 'online' ? '' : A.town(a)].filter(Boolean).join(' · '))}</p>
      ${address(a)}${organizer(a)}
      ${a.description ? `<p class="ag-text">${esc(a.description)}</p>` : ''}
      ${joining(a)}${contact(a)}
      <p class="ag-links">${mainLinks(a)}${a.cancelled || isPast(a) ? '' : `<button type="button" data-ics="${a.id}">Añadir a mi calendario</button>`}
        <button type="button" data-share="${a.id}">Copiar el enlace</button></p>
      ${followHtml(a)}
    </div></div>`;
  dialog.dataset.activity = a.id;
  loadNews(a, dialog);
  loadBot(a, dialog);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  const page = new URL(A.pageUrl(a));
  history.replaceState(null, '', page.pathname + page.hash);
}
dialog.addEventListener('close', () => history.replaceState(null, '', listUrl()));
function listUrl() {
  const q = new URLSearchParams();
  for (const k of state.tipos) q.append('tipo', k);
  if (state.vista !== 'lista') q.set('vista', state.vista);
  return (state.isla ? `/agenda/canarias/${state.isla}/` : '/agenda.html') + (q.size ? '?' + q : '');
}

function listHtml(rows) {
  const groups = new Map();
  for (const a of rows) {
    const g = a.starts_on < today ? 'En marcha' : monthName(a.starts_on.slice(0, 7));
    groups.set(g, [...(groups.get(g) || []), a]);
  }
  return [...groups].map(([name, items]) => `<section><h2 class="ag-month">${esc(name)}</h2>${items.map(card).join('')}</section>`).join('');
}

// ---------- Calendario ----------
function calendarHtml(rows) {
  const first = state.month + '-01';
  const blanks = (A.date(first).getUTCDay() + 6) % 7;       // la semana empieza en lunes
  const days = [];
  for (let d = first; d.startsWith(state.month); d = A.addDays(d, 1)) days.push(d);
  // 4 de enero de 2027 es lunes.
  const week = [0, 1, 2, 3, 4, 5, 6].map((n) => A.fmt({ weekday: 'short' }).format(A.date(A.addDays('2027-01-04', n))));
  const last = all.reduce((m, a) => (lastVisible(a) > m ? lastVisible(a) : m), today).slice(0, 7);
  const oldest = all.reduce((m, a) => (a.starts_on < m ? a.starts_on : m), today).slice(0, 7);
  const cells = days.map((d) => {
    const on = rows.filter((a) => inDay(a, d));
    const n = Number(d.slice(8));
    const cls = `ag-cell${d === today ? ' is-today' : d < today ? ' is-past' : ''}`;
    if (!on.length) return `<div class="${cls}"><span class="ag-n">${n}</span></div>`;
    const label = `${A.fmt({ day: 'numeric', month: 'long' }).format(A.date(d))}: ${on.length === 1 ? '1 actividad' : on.length + ' actividades'}`;
    return `<button type="button" class="${cls} has" data-day="${d}" aria-pressed="${state.day === d}" aria-label="${esc(label)}"><span class="ag-n">${n}</span>
      <span class="ag-names">${on.slice(0, 2).map((a) => `<span${a.cancelled ? ' class="off"' : ''}>${esc(a.title)}</span>`).join('')}${on.length > 2 ? `<span class="more">y ${on.length - 2} más</span>` : ''}</span>
      <span class="ag-dot">${on.length}</span></button>`;
  }).join('');
  const from = state.day || first, to = state.day || days.at(-1);
  const below = rows.filter((a) => a.starts_on <= to && lastVisible(a) >= from);
  return `<div class="ag-cal"><div class="ag-cal-head">
      <button type="button" data-month="-1" aria-label="Mes anterior"${state.month <= oldest ? ' disabled' : ''}>←</button>
      <h2 aria-live="polite">${esc(monthName(state.month))}</h2>
      <button type="button" data-month="1" aria-label="Mes siguiente"${state.month >= last ? ' disabled' : ''}>→</button></div>
    <div class="ag-grid"><div class="ag-week" aria-hidden="true">${week.map((w) => `<span>${esc(w)}</span>`).join('')}</div>
      ${'<div class="ag-cell is-blank"></div>'.repeat(blanks)}${cells}</div></div>
    <section><h2 class="ag-month">${state.day ? esc(A.fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(A.date(state.day)).replace(/^./, (c) => c.toUpperCase())) : 'Todo el mes'}
      ${state.day ? '<button type="button" class="ag-link" data-day="">Ver todo el mes</button>' : ''}</h2>
      ${below.map(card).join('') || `<p class="ag-empty">No hay actividades este mes${state.isla || state.tipos.length ? ' con estos filtros' : ''}.</p>`}</section>`;
}

// ---------- Página ----------
const invite = `<p>¿Organizan algo? Las entidades verificadas del mapa pueden <a href="/mi-ficha/?para=actividad">anunciarlo aquí</a>.</p>`;

// Todas, cada isla y Online, siempre a la vista.
function islandBar() {
  const list = [{ value: '', label: 'Todas' }, { value: 'online', label: 'Online' }, ...(cfg.map.layers || []).filter((l) => l.slug !== 'canarias').map((l) => ({ value: l.slug, label: l.label }))];
  return `<div class="ag-islands" role="group" aria-label="Isla u online">${list.map((o) =>
    `<button type="button" data-island="${esc(o.value)}" aria-pressed="${o.value === state.isla}">${esc(o.label)}</button>`).join('')}</div>
    ${state.isla && state.isla !== 'online' ? '<p class="ag-note">Se ven también las actividades online, que valen para todas las islas.</p>' : ''}`;
}
// Uno o varios tipos: solo los que tienen actividades en la isla elegida, con su número.
function kindBar() {
  const base = all.filter((a) => (state.vista === 'calendario' || !isPast(a) || !all.some((x) => !isPast(x))) && inPlace(a, state.isla));
  const kinds = [...new Set([...(cfg.agenda.kinds || []), ...all.map((a) => a.kind).filter(Boolean)])]
    .map((k) => ({ k, n: base.filter((a) => a.kind === k).length })).filter((o) => o.n || state.tipos.includes(o.k));
  return kinds.length ? `<div class="ag-kinds" role="group" aria-label="Tipos de actividad">${kinds.map(({ k, n }) =>
    `<button type="button" data-kind="${esc(k)}" aria-pressed="${state.tipos.includes(k)}">${esc(k)} <span>${n}</span></button>`).join('')}</div>` : '';
}

// Las próximas; si no hay, las últimas que hubo. Todas las pasadas siguen en el calendario.
function listView(upcoming, past) {
  if (!upcoming.length && !past.length) {
    return '<p class="ag-empty">Nada con estos filtros. <button type="button" class="ag-link" data-clear>Quitar los filtros</button></p>';
  }
  const older = past.length ? `<p class="ag-older"><button type="button" class="ag-link" data-older="${past[0].starts_on.slice(0, 7)}">Ver las pasadas en el calendario</button></p>` : '';
  if (upcoming.length) return listHtml(upcoming) + older;
  return `<p class="ag-empty">Ahora mismo no hay actividades por venir${state.isla || state.tipos.length ? ' con estos filtros. <button type="button" class="ag-link" data-clear>Quitar los filtros</button>' : '.'}</p>
    <section><h2 class="ag-month">Las últimas</h2>${past.slice(0, 6).map(card).join('')}</section>${older}`;
}

function render() {
  const rows = all.filter((a) => matches(a));
  const upcoming = rows.filter((a) => !isPast(a));
  const past = rows.filter(isPast).reverse();
  if (!all.length) {
    root.innerHTML = `<div class="ag-none"><h2>Todavía no hay actividades</h2>${invite}</div>`;
    return;
  }
  const view = (v, text) => `<button type="button" data-view="${v}" aria-pressed="${state.vista === v}">${text}</button>`;
  root.innerHTML = `${islandBar()}<div class="ag-bar">${kindBar()}
      <div class="ag-views" role="group" aria-label="Cómo verla">${view('lista', 'Lista')}${view('calendario', 'Calendario')}</div></div>
    ${state.vista === 'calendario' ? calendarHtml(rows) : listView(upcoming, past)}
    <div class="ag-invite">${invite}</div>`;
  history.replaceState(null, '', listUrl());
}

// Vuelve a pintar y deja el foco en el mismo control.
function update(focus) {
  render();
  if (focus) root.querySelector(focus)?.focus();
}

async function onClick(ev) {
  if (ev.target === dialog) { dialog.close(); return; }     // fuera del recuadro
  const b = ev.target.closest('button');
  if (!b) {
    const box = ev.target.closest('[data-card]');
    if (box && !ev.target.closest('a') && !String(getSelection())) openCard(all.find((x) => x.id === Number(box.dataset.card)));
    return;
  }
  const d = b.dataset;
  if (d.open) openCard(all.find((x) => x.id === Number(d.open)));
  else if ('close' in d) dialog.close();
  else if ('island' in d) { state.isla = d.island; state.day = ''; update(`[data-island="${d.island}"]`); }
  else if (d.kind) {
    state.tipos = state.tipos.includes(d.kind) ? state.tipos.filter((k) => k !== d.kind) : [...state.tipos, d.kind];
    state.day = '';
    update(`[data-kind="${CSS.escape(d.kind)}"]`);
  } else if (d.view) { state.vista = d.view; state.day = ''; update(`[data-view="${d.view}"]`); }
  else if (d.older) { state.vista = 'calendario'; state.month = d.older; state.day = ''; update('[data-view="calendario"]'); root.scrollIntoView({ block: 'start' }); }
  else if ('clear' in d) { state.isla = ''; state.tipos = []; update('[data-island]'); }
  else if (d.month) { state.month = shiftMonth(state.month, Number(d.month)); state.day = ''; update(`[data-month="${d.month}"]`); }
  else if ('day' in d) { state.day = state.day === d.day ? '' : d.day; update(d.day ? `.ag-cell[data-day="${d.day}"]` : '[data-month="1"]'); }
  else if (d.ics) {
    const a = all.find((x) => x.id === Number(d.ics));
    const file = document.createElement('a');
    file.href = URL.createObjectURL(new Blob([ics(a, A)], { type: 'text/calendar' }));
    file.download = `actividad-${a.id}.ics`;
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 10000);
  } else if (d.share) {
    const url = A.pageUrl(all.find((x) => x.id === Number(d.share)));
    try { await navigator.clipboard.writeText(url); b.textContent = 'Enlace copiado'; } catch { b.textContent = 'Cópialo de la barra de direcciones'; }
  }
}
root.addEventListener('click', onClick);
dialog.addEventListener('click', onClick);

// Enlace a una actividad: se abre, aunque los filtros la escondieran.
function show(a) {
  const { id } = a;
  if (!document.getElementById('actividad-' + id)) { Object.assign(state, { isla: '', tipos: [], day: '', ...(isPast(a) ? { vista: 'calendario', month: a.starts_on.slice(0, 7) } : { vista: 'lista' }) }); render(); }
  const box = document.getElementById('actividad-' + id);
  box.scrollIntoView({ block: 'center' });
  box.focus({ preventScroll: true });
  openCard(a);
}
const fromHash = () => all.find((x) => x.id === Number((location.hash.match(/^#actividad-(\d+)$/) || [])[1]));
window.addEventListener('hashchange', () => { const a = fromHash(); if (a) show(a); });

try {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/public_activities?select=*&order=starts_on.desc,starts_at.desc.nullslast,id.desc&limit=1000`, {
    headers: { apikey: cfg.supabaseAnonKey }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  await window.AVFotos.lista;
  all = (await res.json()).reverse();     // si algún día pasan de 1000, faltan las más antiguas
  // El calendario se abre en el mes de la próxima actividad o, si no hay, en el de la última.
  const next = all.find((a) => !isPast(a));
  if (!onDay && (next ? next.starts_on > today : all.length)) state.month = (next || all.at(-1)).starts_on.slice(0, 7);
  const asked = slug ? all.find((x) => x.path === route) || all.find((x) => x.old_paths?.includes(route)) : fromHash();
  render();
  if (asked) show(asked);
  else if (slug) root.insertAdjacentHTML('afterbegin', '<p class="ag-gone" role="status">Esa actividad ya no está en la agenda. Estas son las demás.</p>');
} catch {
  root.innerHTML = '<p class="ag-empty">No se ha podido cargar la agenda. Prueben a recargar la página en un momento.</p>';
}

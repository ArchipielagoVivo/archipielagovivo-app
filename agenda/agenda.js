/*
 * ARCHIPIÉLAGO VIVO · AGENDA PÚBLICA
 * Lee public_activities (solo lo aprobado, de entidades verificadas) y lo
 * enseña en lista o en calendario, con filtro por isla y tema. Solo anuncia y
 * enlaza: no hay reservas ni pagos.
 */
import { ics } from './ics.js';

const A = window.AVAgenda;
const cfg = window.MAPA_CONFIG;
const root = document.getElementById('agenda');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const imageUrl = (img) => `${cfg.supabaseUrl}/storage/v1/object/public/${cfg.imagesBucket || 'item-images'}/${img.split('/').map(encodeURIComponent).join('/')}`;
const link = (url, text, cls = '') => (/^https?:\/\//i.test(url || '') ? `<a${cls && ` class="${cls}"`} href="${esc(url)}" target="_blank" rel="noopener">${text}</a>` : '');

const today = A.today();
const params = new URLSearchParams(location.search);
const state = {
  isla: params.get('isla') || '', tema: params.get('tema') || '',
  vista: params.get('vista') === 'calendario' ? 'calendario' : 'lista',
  month: today.slice(0, 7), day: ''
};
let all = [];

const monthName = (ym) => A.fmt({ month: 'long', year: 'numeric' }).format(A.date(ym + '-01')).replace(/^./, (c) => c.toUpperCase());
const shiftMonth = (ym, n) => { const d = A.date(ym + '-01'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const lastVisible = (a) => (A.overnight(a) ? a.starts_on : a.ends_on);
const inDay = (a, day) => a.starts_on <= day && lastVisible(a) >= day;
// Lo que es online vale para todas las islas: sale también al elegir una.
const inPlace = (a, v) => !v || (v === 'online' ? a.mode !== 'in_person' : a.mode === 'online' || a.layer === v || a.layer === 'canarias');
const matches = (a, but = '') => (but === 'isla' || inPlace(a, state.isla))
  && (but === 'tema' || !state.tema || a.topic === state.tema);

// ---------- Una actividad ----------
function card(a) {
  const first = a.starts_on;
  const place = A.where(a);
  const map = a.mode !== 'online' && a.address
    ? link(A.mapUrl(a), 'Ver dónde es') : '';
  const more = a.description || a.img;
  return `<article class="ag-card${a.cancelled ? ' is-cancelled' : ''}" id="actividad-${a.id}" tabindex="-1">
    <p class="ag-day" aria-hidden="true"><span>${esc(A.fmt({ weekday: 'short' }).format(A.date(first)))}</span><strong>${A.date(first).getUTCDate()}</strong><span>${esc(A.fmt({ month: 'short' }).format(A.date(first)))}</span></p>
    <div class="ag-body">
      <h3>${a.cancelled ? '<span class="ag-off">Cancelada</span> ' : ''}${a.mode === 'online' ? '<span class="ag-online">Online</span> ' : ''}<span class="ag-title">${esc(a.title)}</span></h3>
      <p class="ag-when">${esc(A.when(a))}</p>
      ${a.mode === 'online' ? '' : `<p>${esc(place)}${map ? ' · ' + map : ''}</p>`}
      <p class="ag-meta">Organiza <a href="/map/?item=${encodeURIComponent(a.item_id)}">${esc(a.item_name)}</a> · ${esc(A.cost(a))} · ${esc(a.topic)}</p>
      ${a.mode !== 'in_person' && !a.join_url ? '<p class="ag-meta">El enlace de videoconferencia se da al apuntarse.</p>' : ''}
      ${a.contact ? `<p>Contacto: ${A.contactHtml(a.contact)}</p>` : ''}
      ${more ? `<details><summary>Leer más</summary>${a.img ? `<img src="${esc(imageUrl(a.img))}" alt="Cartel o imagen de ${esc(a.title)}" loading="lazy">` : ''}
        ${a.description ? `<p class="ag-text">${esc(a.description)}</p>` : ''}</details>` : ''}
      ${a.cancelled ? '' : `<p class="ag-links">${link(a.url, 'Web del evento', 'ag-main')}${link(a.join_url, 'Entrar en la videoconferencia')}
        <button type="button" data-ics="${a.id}">Añadir a mi calendario</button>
        <button type="button" data-share="${a.id}">Copiar el enlace</button></p>`}
    </div></article>`;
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
  const last = all.reduce((m, a) => (a.ends_on > m ? a.ends_on : m), today).slice(0, 7);
  const cells = days.map((d) => {
    const on = rows.filter((a) => inDay(a, d));
    const n = Number(d.slice(8));
    const cls = `ag-cell${d === today ? ' is-today' : ''}`;
    if (!on.length) return `<div class="${cls}"><span class="ag-n">${n}</span></div>`;
    const label = `${A.fmt({ day: 'numeric', month: 'long' }).format(A.date(d))}: ${on.length === 1 ? '1 actividad' : on.length + ' actividades'}`;
    return `<button type="button" class="${cls} has" data-day="${d}" aria-pressed="${state.day === d}" aria-label="${esc(label)}"><span class="ag-n">${n}</span>
      <span class="ag-names">${on.slice(0, 2).map((a) => `<span${a.cancelled ? ' class="off"' : ''}>${esc(a.title)}</span>`).join('')}${on.length > 2 ? `<span class="more">y ${on.length - 2} más</span>` : ''}</span>
      <span class="ag-dot">${on.length}</span></button>`;
  }).join('');
  const from = state.day || first, to = state.day || days.at(-1);
  const below = rows.filter((a) => a.starts_on <= to && lastVisible(a) >= from);
  return `<div class="ag-cal"><div class="ag-cal-head">
      <button type="button" data-month="-1" aria-label="Mes anterior"${state.month <= today.slice(0, 7) ? ' disabled' : ''}>←</button>
      <h2 aria-live="polite">${esc(monthName(state.month))}</h2>
      <button type="button" data-month="1" aria-label="Mes siguiente"${state.month >= last ? ' disabled' : ''}>→</button></div>
    <div class="ag-grid"><div class="ag-week" aria-hidden="true">${week.map((w) => `<span>${esc(w)}</span>`).join('')}</div>
      ${'<div class="ag-cell is-blank"></div>'.repeat(blanks)}${cells}</div></div>
    <section><h2 class="ag-month">${state.day ? esc(A.fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(A.date(state.day)).replace(/^./, (c) => c.toUpperCase())) : 'Todo el mes'}
      ${state.day ? '<button type="button" class="ag-link" data-day="">Ver todo el mes</button>' : ''}</h2>
      ${below.map(card).join('') || `<p class="ag-empty">No hay actividades este mes${state.isla || state.tema ? ' con estos filtros' : ''}.</p>`}</section>`;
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
function topicSelect() {
  const base = all.filter((a) => a.ends_on >= today && matches(a, 'tema'));
  const topics = [...new Set([...(cfg.agenda.topics || []), ...all.map((a) => a.topic)])]
    .map((t) => ({ t, n: base.filter((a) => a.topic === t).length })).filter((o) => o.n || o.t === state.tema);
  return `<label>Tema <select data-filter="tema"><option value="">Todos</option>${topics.map(({ t, n }) =>
    `<option value="${esc(t)}"${t === state.tema ? ' selected' : ''}>${esc(t)} (${n})</option>`).join('')}</select></label>`;
}

function render() {
  const rows = all.filter((a) => matches(a));
  const upcoming = rows.filter((a) => a.ends_on >= today);
  if (!all.some((a) => a.ends_on >= today)) {
    root.innerHTML = `<div class="ag-none"><h2>Todavía no hay actividades por venir</h2>${invite}</div>`;
    return;
  }
  const view = (v, text) => `<button type="button" data-view="${v}" aria-pressed="${state.vista === v}">${text}</button>`;
  root.innerHTML = `${islandBar()}<div class="ag-bar">${topicSelect()}
      <div class="ag-views" role="group" aria-label="Cómo verla">${view('lista', 'Lista')}${view('calendario', 'Calendario')}</div></div>
    ${state.vista === 'calendario' ? calendarHtml(rows) : upcoming.length ? listHtml(upcoming)
      : '<p class="ag-empty">Nada con estos filtros. <button type="button" class="ag-link" data-clear>Quitar los filtros</button></p>'}
    <div class="ag-invite">${invite}</div>`;
  const q = new URLSearchParams();
  for (const k of ['isla', 'tema']) if (state[k]) q.set(k, state[k]);
  if (state.vista !== 'lista') q.set('vista', state.vista);
  history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
}

// Vuelve a pintar y deja el foco en el mismo control.
function update(focus) {
  render();
  if (focus) root.querySelector(focus)?.focus();
}

root.addEventListener('change', (ev) => {
  const key = ev.target.dataset.filter;
  if (!key) return;
  state[key] = ev.target.value;
  state.day = '';
  update(`[data-filter="${key}"]`);
});
root.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if ('island' in d) { state.isla = d.island; state.day = ''; update(`[data-island="${d.island}"]`); }
  else if (d.view) { state.vista = d.view; state.day = ''; update(`[data-view="${d.view}"]`); }
  else if ('clear' in d) { state.isla = state.tema = ''; update('[data-island]'); }
  else if (d.month) { state.month = shiftMonth(state.month, Number(d.month)); state.day = ''; update(`[data-month="${d.month}"]`); }
  else if ('day' in d) { state.day = state.day === d.day ? '' : d.day; update(d.day ? `.ag-cell[data-day="${d.day}"]` : '[data-month="1"]'); }
  else if (d.ics) {
    const a = all.find((x) => x.id === Number(d.ics));
    const file = document.createElement('a');
    file.href = URL.createObjectURL(new Blob([ics(a, A, cfg.agenda.publicUrl)], { type: 'text/calendar' }));
    file.download = `actividad-${a.id}.ics`;
    file.click();
    setTimeout(() => URL.revokeObjectURL(file.href), 10000);
  } else if (d.share) {
    const url = `${location.origin}${location.pathname}#actividad-${d.share}`;
    try { await navigator.clipboard.writeText(url); b.textContent = 'Enlace copiado'; } catch { location.hash = 'actividad-' + d.share; b.textContent = 'Cópialo de la barra de direcciones'; }
  }
});

// Enlace a una actividad: se abre, aunque los filtros la escondieran.
function openHash() {
  const id = Number((location.hash.match(/^#actividad-(\d+)$/) || [])[1]);
  const a = id && all.find((x) => x.id === id);
  if (!a || a.ends_on < today) return;
  if (!document.getElementById('actividad-' + id)) { Object.assign(state, { isla: '', tema: '', vista: 'lista', day: '' }); render(); }
  const box = document.getElementById('actividad-' + id);
  box.querySelector('details')?.setAttribute('open', '');
  box.scrollIntoView({ block: 'center' });
  box.focus({ preventScroll: true });
}
window.addEventListener('hashchange', openHash);

try {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/public_activities?select=*&ends_on=gte.${today.slice(0, 7)}-01&order=starts_on,starts_at.nullsfirst,id`, {
    headers: { apikey: cfg.supabaseAnonKey }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  all = await res.json();
  // El calendario se abre en el mes de la próxima actividad, no en uno vacío.
  const next = all.find((a) => a.ends_on >= today);
  if (next && next.starts_on > today) state.month = next.starts_on.slice(0, 7);
  render();
  openHash();
} catch {
  root.innerHTML = '<p class="ag-empty">No se ha podido cargar la agenda. Prueben a recargar la página en un momento.</p>';
}

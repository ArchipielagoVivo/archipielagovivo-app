/*
 * ARCHIPIÉLAGO VIVO · PANEL DE ADMINISTRACIÓN
 * Página estática: entra con enlace mágico, lista altas pendientes,
 * permite editar, subir imagen, verificar, ocultar o rechazar.
 * La seguridad la ponen las políticas RLS de Supabase, no esta página.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { initBlog } from './blog.js';
import { initTv } from './tv.js';
import { initImport, googleSheet } from './import.js';
import { initTeamItems } from './team-items.js';
import { initItemActions, isHidden } from './item-actions.js';
import { initAgenda } from './agenda.js';
import { initSubscribers } from './subscribers.js';
import { initFormFeedback } from './form-feedback.js';
import { initItemTable, initQuickImage, PERMITS, permit, readConsents } from './item-table.js';
import { linkProblem, linkProblems } from './links.js';
import { renderChanges } from '../mi-ficha/changes.js';

const cfg = window.MAPA_CONFIG;
const BUCKET = cfg.imagesBucket || 'item-images';
const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// ---------- Marca ----------
document.title = 'Panel · ' + cfg.name;
$('#ad-name').textContent = cfg.name;
if (cfg.theme?.logo) $('#ad-logo').src = cfg.theme.logo;
if (cfg.theme?.primary) document.documentElement.style.setProperty('--p', cfg.theme.primary);
if (cfg.theme?.accent) document.documentElement.style.setProperty('--a', cfg.theme.accent);

// ---------- Tipos de elemento ----------
// Los campos de cada elemento salen de item_types.fields.
let types = [];
const typeOf = (slug) => types.find((t) => t.slug === slug) || { slug, label: slug, fields: [] };
const FIELD_TYPES = {
  text: 'Texto corto', textarea: 'Texto largo', url: 'Enlace', email: 'Correo', phone: 'Teléfono',
  number: 'Número', date: 'Fecha', select: 'Lista (una opción)', multiselect: 'Lista (varias opciones)',
  boolean: 'Sí / No', social: 'Red social', tags: 'Etiquetas'
};

// ---------- Estado ----------
let session = null;
let me = null; // fila de staff
let entities = []; // elementos (tabla items)
let consents = null; // id de la ficha → sus permisos; null si no se han podido leer
let asTable = false; // el listado, en tabla o en tarjetas
let proposals = new Map(); // id de la ficha → cambios propuestos pendientes
let locations = [];
let current = null; // entidad abierta en el editor
let currentView = null; // menú abierto

const imageUrl = (img) => {
  if (!img) return null;
  if (/^https?:\/\//i.test(img)) return img;
  return sb.storage.from(BUCKET).getPublicUrl(img).data.publicUrl;
};

// Lo que aceptó la ficha, en frases que dicen qué puede hacer el equipo.
// Solo lo que se le preguntó: lo que no consta no sale (salvo publicar),
// YouTube y TV solo con vídeo y WhatsApp solo si lo dio en su día.
const PERMIT_SAYS = {
  publication: { yes: 'Se puede publicar en el mapa.', no: 'No marcó el permiso para salir en el mapa: no se puede publicar.', withdrawn: 'Retiró el permiso para salir en el mapa.', none: 'No consta permiso para publicarla en el mapa.' },
  newsletter: { yes: 'Recibe las novedades por correo.', no: 'No marcó recibir las novedades por correo: no se le mandan.', withdrawn: 'Se dio de baja de las novedades.' },
  telegram: { yes: 'Pidió entrar en la comunidad de Telegram.', no: 'No marcó entrar en la comunidad de Telegram: no se le invita.', withdrawn: 'Ya no quiere estar en Telegram.' },
  whatsapp: { yes: 'Pidió entrar en la comunidad de WhatsApp (la antigua).', withdrawn: 'Retiró el permiso para WhatsApp.' },
  youtube: { yes: 'Se puede subir una copia de su vídeo a YouTube.', no: 'No marcó subir su vídeo a YouTube: no se sube.', withdrawn: 'Retiró el permiso para YouTube.' },
  tv: { yes: 'Su vídeo puede salir en Archipiélago Vivo TV.', no: 'No marcó poner su vídeo en Archipiélago Vivo TV: no sale.', withdrawn: 'Retiró el permiso para la TV.' }
};
function permitFacts(item) {
  const title = item.source === 'team' ? 'Permisos (ficha añadida por el equipo)'
    : item.source === 'import' ? 'Lo que aceptó en el formulario anterior'
    : 'Lo que aceptó al inscribirse';
  if (!consents) return `<dt>${title}</dt><dd>No se han podido leer: recarguen la página.</dd>`;
  const rows = consents.get(item.id) || [];
  const video = !!String(item.data?.video || '').trim();
  // Escribir por dudas sobre la ficha va con estar en el mapa: no se enseña.
  const lines = PERMITS.filter((p) => p.key !== 'contact' && (video || !['youtube', 'tv'].includes(p.key))).map((p) => {
    const st = permit(rows, p);
    const text = PERMIT_SAYS[p.key]?.[st];
    return text ? `<li class="it-${st === 'yes' ? 'yes' : st === 'none' ? 'none' : 'no'}">${esc(text)}</li>` : '';
  }).join('');
  return `<dt>${title}</dt><dd><ul class="ed-permits">${lines}</ul></dd>`;
}

const show = (id) => {
  ['#view-login', '#view-noaccess', '#view-list', '#view-blog', '#view-locations', '#view-team', '#view-outreach', '#view-settings', '#view-types', '#view-team-items', '#view-subscribers', '#view-form-feedback', '#view-agenda'].forEach((v) => { $(v).hidden = v !== id; });
};

const flash = (el, text, kind = '') => { el.textContent = text; el.className = 'msg ' + kind; };

const blog = initBlog({ sb, cfg, esc, norm, flash, getSession: () => session });
const tv = initTv({ sb, esc, getSession: () => session });
initImport({ box: $('#imp-card'), source: googleSheet, sb, esc, flash, getTypes: () => types, afterImport: () => loadLocations() });
const formFeedback = initFormFeedback({ sb, esc, flash, locale: cfg.locale || 'es', isAdmin: () => me?.role === 'admin' });
const subscribers = initSubscribers({ sb, esc, norm, flash, locale: cfg.locale || 'es', isAdmin: () => me?.role === 'admin', open: async (id) => {
  await loadEntities();
  const e = entities.find((x) => x.id === id);
  if (e) openEditor(e);
} });
const onlyAgenda = () => me?.role === 'agenda';
const agenda = initAgenda({ sb, cfg, esc, flash, bucket: BUCKET, canOpen: () => !onlyAgenda(), open: async (id) => {
  await loadEntities();
  const e = entities.find((x) => x.id === id);
  if (e) openEditor(e);
} });
const teamItems = initTeamItems({ sb, esc, flash, bucket: BUCKET, getTypes: () => types, open: async (id) => {
  await loadEntities();
  openEditor(entities.find((e) => e.id === id));
}, find: async (id) => {
  await loadEntities();
  return entities.find((e) => e.id === id);
}, merge: async (id) => {
  await loadEntities();
  const e = entities.find((x) => x.id === id);
  if (e) actions.openMerge(e);
} });
const actions = initItemActions({
  sb, esc, flash, bucket: BUCKET, imageUrl, storedPath, typeOf, getItems: () => entities, reasons: hiddenReasons,
  done: async (text) => {
    if ($('#editor').open) $('#editor').close();
    await loadEntities();
    if ($('#view-team-items').hidden) { flash($('#list-msg'), text, 'ok'); return; }
    await teamItems.load();
    flash($('#ti-msg'), text, 'ok');
  }
});

// ---------- Sesión ----------
async function boot() {
  const { data } = await sb.auth.getSession();
  session = data.session;
  sb.auth.onAuthStateChange((_ev, s) => {
    const changed = (s?.user?.id || null) !== (session?.user?.id || null);
    session = s;
    if (changed) route();
  });
  route();
}

async function route() {
  $('#ad-user').innerHTML = '';
  if (!session) { $('#ad-nav').hidden = true; show('#view-login'); return; }

  $('#ad-user').innerHTML = `<span>${esc(session.user.email)}</span><button id="logout">Salir</button>`;
  $('#logout').onclick = () => sb.auth.signOut();

  const { data: staffRow } = await sb.from('staff').select('*').eq('user_id', session.user.id).maybeSingle();
  me = staffRow;
  if (!me) {
    $('#ad-nav').hidden = true;
    $('#noaccess-email').textContent = session.user.email;
    // Solo se ofrece si el panel aún no tiene a nadie (la función lo comprueba).
    const { data: empty } = await sb.rpc('staff_is_empty');
    $('#claim-box').hidden = empty !== true;
    show('#view-noaccess');
    return;
  }

  $('#ad-nav').hidden = false;
  // El rol «agenda» solo entra a la agenda; la base de datos no le da nada más.
  const only = onlyAgenda();
  $$('#ad-nav a').forEach((b) => { b.hidden = only ? b.dataset.view !== 'agenda' : 'admin' in b.dataset && me.role !== 'admin'; });
  currentView = null;
  agenda.loadTips();
  if (only) { await openFromHash(); return; }
  await Promise.all([loadLocations(), loadTypes()]);
  loadOutreachCount();
  if (me.role === 'admin') teamItems.loadClaims();
  // Difusión y otros menús usan las fichas; el listado ya las carga al abrirse.
  const view = viewFromHash();
  if (view && !isList(view)) await loadEntities();
  await openFromHash();
}

// Cada menú tiene su dirección (…/admin/#/todas), que está en su enlace.
// Así, al recargar o ir atrás, se vuelve al mismo sitio.
const isList = (view) => view === 'pending' || view === 'all';
const setHash = (view) => history.replaceState(null, '', $(`#ad-nav a[data-view="${view}"]`).getAttribute('href'));
// El menú de la dirección, si existe y esta persona puede verlo.
function viewFromHash() {
  const link = $$('#ad-nav a').find((a) => a.getAttribute('href') === location.hash);
  return link && !link.hidden ? link.dataset.view : null;
}

// Además de los menús, enlace directo a una ficha (aviso por correo, «cerca»): …/admin/#/item/<id>
async function openFromHash() {
  const m = !onlyAgenda() && location.hash.match(/^#\/(?:item|entity)\/([A-Za-z0-9-]+)/);
  $$('dialog[open]').forEach((d) => d.close());
  if (m) {
    if (!currentView) await openView('pending');
    const e = entities.find((x) => x.id === m[1].toUpperCase());
    if (e) openEditor(e); else setHash(currentView);
    return;
  }
  const view = viewFromHash() || (onlyAgenda() ? 'agenda' : 'pending');
  setHash(view);
  await openView(view);
}
window.addEventListener('hashchange', () => { if (me) openFromHash(); });

$('#login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const email = new FormData(ev.target).get('email');
  const msg = $('#login-msg');
  flash(msg, 'Enviando…');
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: location.origin + location.pathname }
  });
  if (error) flash(msg, 'No se pudo enviar: ' + error.message, 'err');
  else flash(msg, 'Listo. Revisa tu correo y abre el enlace desde este mismo navegador.', 'ok');
});

$('#logout-2').onclick = () => sb.auth.signOut();
$('#claim-btn').onclick = async () => {
  const { data, error } = await sb.rpc('claim_first_admin');
  if (error || !data) alert('No se pudo: ' + (error?.message || 'ya hay alguien en el equipo'));
  route();
};

// ---------- Navegación ----------
$('#ad-nav').addEventListener('click', (ev) => {
  // Al cambiar de menú, el enlace cambia la dirección y eso lo abre.
  // Si ya estaba abierto, se vuelve a cargar.
  const a = ev.target.closest('a[data-view]');
  if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey || a.getAttribute('href') !== location.hash) return;
  ev.preventDefault();
  openView(a.dataset.view);
});

async function openView(view) {
  currentView = view;
  $$('#ad-nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === view);
    if (a.dataset.view === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (isList(view)) {
    $('#list-filter').value = view === 'pending' ? 'pending' : 'all';
    ['#list-data', '#list-image'].forEach((s) => { $(s).value = ''; });
    asTable = view === 'all';
    show('#view-list');
    await loadEntities();
  } else if (view === 'agenda') {
    show('#view-agenda');
    await agenda.load();
  } else if (view === 'blog') {
    show('#view-blog');
    await blog.load();
  } else if (view === 'locations') {
    show('#view-locations');
    renderLocations();
  } else if (view === 'team') {
    show('#view-team');
    await loadTeam();
  } else if (view === 'outreach') {
    show('#view-outreach');
    await loadOutreach();
  } else if (view === 'subscribers') {
    show('#view-subscribers');
    await subscribers.load();
  } else if (view === 'form-feedback') {
    show('#view-form-feedback');
    await formFeedback.load();
  } else if (view === 'team-items') {
    show('#view-team-items');
    await teamItems.load();
  } else if (view === 'types') {
    show('#view-types');
    await loadTypes();
    renderTypes();
  } else if (view === 'settings') {
    show('#view-settings');
    await loadSettings();
  }
}

// ---------- Elementos ----------
async function loadTypes() {
  const { data } = await sb.from('item_types').select('*').order('sort').order('label');
  types = data || [];
  const sel = $('#list-type');
  if (sel) {
    sel.innerHTML = '<option value="">Todos los tipos</option>' +
      types.map((t) => `<option value="${esc(t.slug)}">${esc((t.icon ? t.icon + ' ' : '') + (t.label_plural || t.label))}</option>`).join('');
    sel.hidden = types.length < 2;
  }
}

async function loadEntities() {
  $('#list').innerHTML = '<p class="empty">Cargando…</p>';
  const [{ data, error }, changes, permits] = await Promise.all([
    sb.from('items').select('*').order('created_at', { ascending: false }),
    sb.from('item_changes').select('*').eq('status', 'pending'),
    readConsents(sb)
  ]);
  if (error) { $('#list').innerHTML = `<p class="empty">Error: ${esc(error.message)}</p>`; return; }
  entities = data;
  proposals = new Map((changes.data || []).map((c) => [c.item_id, c]));
  consents = permits;
  updateCounts();
  renderList();
}

// Por qué no se ve una ficha oculta o rechazada.
function hiddenReasons(e) {
  const own = (consents?.get(e.id) || []).filter((c) => c.purpose === 'publication');
  const granted = own.some((c) => c.status === 'granted' && !c.withdrawn_at);
  const needs = consents && e.team_state !== 'unclaimed' && typeOf(e.type).requires_publication_consent;
  return [
    e.verification_status === 'rejected' && 'Rechazada por el equipo.',
    e.status !== 'active' && e.source !== 'import' && 'Se quitó del mapa.',
    needs && !granted && (own.length ? 'No dio o retiró el permiso de publicación.' : 'No consta el permiso de publicación.'),
    granted && e.source === 'import' && e.status !== 'active' && 'Tiene permiso: no estaba activa en la hoja de Google o se ocultó después.',
    e.source === 'import' && 'Vino de la hoja de Google.',
    e.team_state && 'La añadió el equipo de oficio.',
    e.verification_notes && 'Notas: ' + e.verification_notes.slice(0, 200)
  ].filter(Boolean);
}

const table = initItemTable({
  esc, imageUrl, select: $('#list-data'), imageSelect: $('#list-image'), getConsents: () => consents, onSort: renderList,
  problems: (e) => linkProblems(typeOf(e.type).fields, e.data)
});
const quickImage = initQuickImage({
  sb, bucket: BUCKET, find: (id) => entities.find((e) => e.id === id),
  message: (text, kind) => flash($('#list-msg'), text, kind),
  done: (e, small) => {
    renderList();
    flash($('#list-msg'), `Imagen de «${e.name}» guardada.${small ? ' Es pequeña y se puede ver borrosa: si encuentran otra más grande, cámbienla en la ficha.' : ''}`, 'ok');
  }
});

function updateCounts() {
  const n = entities.filter((e) => matchesFilter(e, 'pending')).length;
  $('#ad-n-pending').textContent = n || '';
}

const isUnclaimed = (e) => e.team_state === 'unclaimed' && e.verification_status === 'pending';
const noAnswer = (e) => e.team_state === 'unclaimed' || e.team_state === 'declined';

function matchesFilter(e, f) {
  if (f === 'all') return !isHidden(e);
  if (f === 'hidden') return e.status !== 'active' && e.verification_status !== 'rejected';
  if (f === 'pending' && proposals.has(e.id)) return true;
  // Sin respuesta de la entidad no hay nada que verificar (Fichas de oficio).
  if (f === 'pending' && noAnswer(e)) return false;
  // Pendiente de corregir: espera a quien la inscribió, no al equipo.
  // Las de oficio también pueden estar sin publicar.
  const returned = !!e.returned_at && (e.status === 'active' || e.team_state === 'unclaimed') && e.verification_status !== 'rejected';
  if (f === 'returned') return returned;
  if (f === 'pending' && returned) return false;
  if (f === 'rejected') return e.verification_status === 'rejected';
  return e.status === 'active' && e.verification_status === f;
}

function statusBadge(e) {
  if (e.verification_status === 'rejected') return '<span class="badge b-rejected">Rechazada</span>';
  if (e.team_state === 'unclaimed' && e.returned_at && e.verification_status !== 'rejected') {
    return `<span class="badge b-team">De oficio${e.status === 'active' ? '' : ', oculta'}</span> <span class="badge b-returned">Pendiente de corregir</span>`;
  }
  if (e.status !== 'active') return `<span class="badge b-hidden">${e.status === 'hidden' ? 'Oculta' : 'Archivada'}</span>`;
  if (e.team_state === 'unclaimed') return '<span class="badge b-team">De oficio</span>';
  if (e.team_state === 'declined') return '<span class="badge b-hidden">Respondió sin permiso: no sale</span>';
  if (e.returned_at) return '<span class="badge b-returned">Pendiente de corregir</span>';
  if (e.verification_status === 'verified') return '<span class="badge b-verified">Verificada</span>';
  return '<span class="badge b-pending">Por verificar</span>';
}

function locLabel(id) {
  return locations.find((l) => l.id === id)?.label || '';
}

function renderList() {
  flash($('#list-msg'), '');
  const f = $('#list-filter').value;
  const ty = $('#list-type')?.value || '';
  const q = norm($('#list-search').value);
  const found = entities
    .filter((e) => !ty || e.type === ty)
    .filter(table.matches)
    .filter((e) => !q || norm([e.name, e.id, e.locality, e.area, e.contributor_email, e.contributor_name,
      ...Object.values(e.data || {}).map((v) => [].concat(v).join(' '))].join(' ')).includes(q));
  const rows = table.sorted(found.filter((e) => matchesFilter(e, f)));
  // Al buscar en «Todas», que no parezca que una oculta no existe.
  const out = f === 'all' && q ? found.filter(isHidden).length : 0;
  const more = out ? `<p class="empty">Hay ${out} más entre las ocultas o rechazadas.</p>` : '';
  const bulk = me?.role === 'admin' && rows.length > 0 && (f === 'hidden' || f === 'rejected');
  $('#list-bulk').hidden = !bulk;
  $('#list').className = asTable ? '' : 'grid';
  $('#list-view').textContent = asTable ? 'Ver en tarjetas' : 'Ver en tabla';
  $('#list-count').textContent = `${rows.length} ${rows.length === 1 ? 'ficha' : 'fichas'}`
    + (consents ? '' : '. No se han podido leer los permisos: recarguen la página.');

  if (!rows.length) {
    $('#list').innerHTML = more || `<p class="empty">${f === 'pending' ? 'No hay nada pendiente de verificar. 🎉' : 'Sin resultados.'}</p>`;
    return;
  }
  if (asTable) {
    $('#list').innerHTML = table.html(rows, {
      pick: bulk,
      extra: (e) => `<small>${esc([typeOf(e.type).label, [e.locality, e.area].filter(Boolean).join(', ') || locLabel(e.location_id)].filter(Boolean).join(' · '))}</small> ${statusBadge(e)}
        ${isHidden(e) ? `<br><small>${hiddenReasons(e).map(esc).join('<br>')}</small>` : ''}`
    }) + '<p class="hint">«—» quiere decir que no consta. Quien se dio de baja del boletín desde un correo solo aparece en Brevo.</p>' + more;
    countBulk();
    return;
  }
  $('#list').innerHTML = rows.map((e) => {
    const t = typeOf(e.type);
    const img = imageUrl(e.img);
    const place = [e.locality, e.area].filter(Boolean).join(', ') || locLabel(e.location_id);
    const when = new Date(e.created_at).toLocaleDateString(cfg.locale || 'es');
    const card = `<button class="item" data-id="${esc(e.id)}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="noimg" style="color:${esc(t.color || '')}">${esc(t.icon || (e.name || '?')[0].toUpperCase())}</span>`}
      <span><h3>${esc(e.name)}</h3>
      <span class="sub">${esc([t.label, place].filter(Boolean).join(' · '))}</span><br>
      <span class="sub">Alta: ${esc(when)} · ${esc(e.id)}</span><br>
      ${statusBadge(e)}${proposals.has(e.id) ? ' <span class="badge b-changes">Cambios por revisar</span>' : ''}
      ${isHidden(e) ? `<br><span class="sub">${hiddenReasons(e).map(esc).join('<br>')}</span>` : ''}</span>
    </button>`;
    return bulk ? `<div class="item-pick"><label class="check"><input type="checkbox" value="${esc(e.id)}" aria-label="Marcar ${esc(e.name)}"> Marcar</label>${card}</div>` : card;
  }).join('') + more;
  countBulk();
}

// Eliminar varias a la vez, solo en los filtros de ocultas y rechazadas.
const marked = () => $$('#list .item-pick input:checked').map((c) => entities.find((e) => e.id === c.value));
function countBulk() {
  const n = marked().length;
  $('#bulk-delete').disabled = !n;
  $('#bulk-delete').textContent = n ? `Eliminar las marcadas (${n})…` : 'Eliminar las marcadas…';
  $('#bulk-all').checked = n > 0 && n === $$('#list .item-pick').length;
}
$('#list').addEventListener('change', countBulk);
$('#bulk-all').addEventListener('change', (ev) => {
  $$('#list .item-pick input').forEach((c) => { c.checked = ev.target.checked; });
  countBulk();
});
$('#bulk-delete').addEventListener('click', () => actions.openDelete(marked()));

$('#list').addEventListener('click', (ev) => {
  const act = ev.target.closest('[data-sort], [data-upload], [data-paste]')?.dataset;
  if (act?.sort) { table.sortBy(act.sort); return; }
  if (act?.upload) { quickImage.upload(act.upload); return; }
  if (act?.paste) { quickImage.paste(act.paste); return; }
  const b = ev.target.closest('.item, .item-open');
  if (b) openEditor(entities.find((e) => e.id === b.dataset.id));
});
$('#list-filter').addEventListener('change', renderList);
$('#list-type')?.addEventListener('change', renderList);
$('#list-search').addEventListener('input', renderList);
// Ordenar por estos datos y poner imágenes se hace en la tabla.
for (const s of ['#list-data', '#list-image']) $(s).addEventListener('change', (ev) => { if (ev.target.value) asTable = true; renderList(); });
$('#list-view').addEventListener('click', () => { asTable = !asTable; renderList(); });
$('#new-entity').addEventListener('click', () => openEditor(null));

// ---------- Editor ----------
function inputFor(f, v) {
  const name = 'data.' + f.key;
  const req = f.required ? ' required' : '';
  const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
  // Un valor guardado que ya no está en la lista se ofrece igual: guardar no lo borra.
  const options = [...new Set([...(f.options || []), ...[].concat(v ?? []).filter((x) => x !== '')].map(String))];
  switch (f.type) {
    case 'textarea': return `<textarea name="${name}"${req}${ph}>${esc(v ?? '')}</textarea>`;
    case 'select': return `<select name="${name}"${req}><option value="">—</option>${options.map((o) =>
      `<option ${String(v) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    case 'boolean': return `<select name="${name}"><option value="">—</option><option value="true" ${v === true ? 'selected' : ''}>Sí</option><option value="false" ${v === false ? 'selected' : ''}>No</option></select>`;
    case 'number': return `<input type="number" step="any" name="${name}" value="${esc(v ?? '')}"${req}>`;
    case 'date': return `<input type="date" name="${name}" value="${esc(v ?? '')}"${req}>`;
    case 'email': return `<input type="email" name="${name}" value="${esc(v ?? '')}"${req}${ph}>`;
    case 'url': return `<input type="url" name="${name}" value="${esc(v ?? '')}"${req}${ph}>`;
    case 'phone': return `<input type="tel" name="${name}" value="${esc(v ?? '')}"${req}${ph}>`;
    default: return `<input type="text" name="${name}" value="${esc(v ?? '')}"${req}${ph}>`;
  }
}

// Listas de varias opciones y etiquetas: el mismo campo con buscador que en
// el formulario (inscripcion/picker.js). Los valores guardados que ya no
// están en la lista se ofrecen igual: guardar no los borra.
const usesPicker = (f) => f.type === 'multiselect' || f.type === 'tags';

function pickerFor(f, v) {
  const free = f.type === 'tags';
  const saved = [].concat(v ?? []).filter((x) => x !== '').map(String);
  const box = window.AVPicker.create({
    name: 'data.' + f.key,
    label: f.label + (f.required ? ' *' : '') + (f.public === false ? ' (solo equipo)' : ''),
    type: free ? 'tags' : 'picker',
    options: free ? undefined : [...new Set([...(f.options || []).map(String), ...saved])],
    synonyms: f.synonyms,
    placeholder: f.placeholder
  }, {
    id: 'ed-f-' + f.key,
    // Las etiquetas privadas de otras fichas no se sugieren.
    loadTags: async () => window.AVPicker.rankTags(entities
      .filter((e) => !(e.private_fields || []).includes(f.key)).map((e) => e.data?.[f.key]))
  });
  box.querySelectorAll(`[name="data.${f.key}"]`).forEach((i) => {
    if (free) i.value = saved.join(', ');
    else i.checked = saved.includes(i.value);
  });
  box.querySelector('.av-picker').dispatchEvent(new Event('av-sync'));
  return box;
}

// Con un ámbito pequeño (barrio), el mismo mapa que en el formulario para
// marcar el punto (inscripcion/point.js). Va a la par de latitud y longitud.
function connectPoint(t) {
  const zones = cfg.map?.zones;
  const small = zones && Object.keys(zones.levels).find((k) => zones.levels[k].radius);
  const territory = small && $(`#ed-fields [name="data.${CSS.escape(zones.field)}"]`);
  if (!territory) return;
  const exact = !t.public_precision || t.public_precision === 'exact';
  territory.closest('label').insertAdjacentHTML('afterend',
    `<div id="ed-point" class="wide" hidden>
       <strong>Punto en el mapa (opcional)</strong>
       <p class="hint">${exact ? 'Toquen el mapa para marcar dónde está. El punto es público y sale como un círculo, salvo que la ubicación sea privada.'
        : 'Este tipo de ficha no publica el punto exacto: solo lo ve el equipo.'}</p>
       <div class="ed-point-map" role="group" aria-label="Mapa para marcar el punto"></div>
       <p class="hint" role="status"></p>
       <button type="button" data-point="mark">Marcar el centro del mapa</button>
       <button type="button" data-point="clear" hidden>Quitar el punto</button>
       <input type="hidden">
     </div>`);
  const box = $('#ed-point');
  const lat = $('#ed-fields [name="lat"]'), lon = $('#ed-fields [name="lon"]');
  const num = (i) => (i.value.trim() === '' ? NaN : Number(i.value.replace(',', '.')));
  const picker = window.AVPoint.connect({
    box: box.querySelector('.ed-point-map'), input: box.querySelector('input'),
    status: box.querySelector('[role="status"]'),
    mark: box.querySelector('[data-point="mark"]'), clear: box.querySelector('[data-point="clear"]'),
    radius: zones.levels[small].radius,
    place: () => locations.find((l) => String(l.id) === $('#ed-fields [name="location_id"]').value) || null,
    onChange: (a, b) => { if (!box.hidden) { lat.value = a ?? ''; lon.value = b ?? ''; } }
  });
  const fromInputs = () => {
    const a = num(lat), b = num(lon);
    if (Number.isFinite(a) && Number.isFinite(b)) picker.set(a, b); else picker.set(null, null);
  };
  const toggle = () => {
    box.hidden = territory.value !== small;
    fromInputs();
  };
  territory.addEventListener('change', toggle);
  lat.addEventListener('change', fromInputs);
  lon.addEventListener('change', fromInputs);
  toggle();
}

// Fichas de oficio sin respuesta: lo único que se puede publicar, y un solo
// enlace. Lo aplica la base de datos (team_public_fields); aquí solo se explica.
const TEAM_LINKS = ['url', 'instagram', 'facebook', 'mastodon', 'pixelfed', 'bsky', 'threads', 'tiktok', 'x', 'youtube', 'linkedin', 'github'];
const TEAM_PUBLIC = ['island', 'location', 'img', 'category', 'description', ...TEAM_LINKS];
const minimal = () => current?.team_state === 'unclaimed';

function renderEditorFields() {
  const t = typeOf(current.type);
  const data = current.data || {};
  // Solo se publica lo marcado. Ficha nueva: todo marcado, y el equipo
  // desmarca lo que no deba salir.
  const pubOptions = [['island', window.AVPlace.words().area], ['location', minimal() ? window.AVPlace.words().locality : 'Municipio y punto en el mapa'], ['img', 'Imagen'],
    ...t.fields.filter((f) => f.public !== false).map((f) => [f.key, f.label])].filter(([k]) => !minimal() || TEAM_PUBLIC.includes(k));
  const pub = new Set(current.public_fields
    || (current.id ? pubOptions.map(([k]) => k).filter((k) => !(current.private_fields || []).includes(k)) : pubOptions.map(([k]) => k)));

  let lastSection = null;
  const fieldsHtml = t.fields.map((f) => {
    const head = f.section && f.section !== lastSection ? `<h3 class="wide sec">${esc(f.section)}</h3>` : '';
    lastSection = f.section || lastSection;
    if (usesPicker(f)) return head + `<div data-picker="${esc(f.key)}"></div>`;
    const wide = f.type === 'textarea' ? 'wide' : '';
    const note = f.public === false ? ' <small>(solo equipo)</small>' : '';
    return head + `<label class="${wide}">${esc(f.label)}${f.required ? ' *' : ''}${note}${inputFor(f, data[f.key])}<small class="link-warn" data-warn="${esc(f.key)}" role="status"></small></label>`;
  }).join('');

  $('#ed-fields').innerHTML =
    `<label class="wide">Nombre *<input name="name" value="${esc(current.name ?? '')}" required></label>
     <label>Tipo<select name="type">${types.map((x) => `<option value="${esc(x.slug)}" ${x.slug === current.type ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
     <label>${esc(window.AVPlace.words().area)}<select id="ed-area"></select></label>
     <label>${esc(window.AVPlace.words().locality)}<select id="ed-town"></select></label>
     <input type="hidden" name="location_id" value="${esc(current.location_id ?? '')}">
     <label>Latitud exacta (opcional)<input name="lat" inputmode="decimal" value="${esc(current.lat ?? '')}"></label>
     <label>Longitud exacta (opcional)<input name="lon" inputmode="decimal" value="${esc(current.lon ?? '')}"></label>` +
    fieldsHtml +
    `<fieldset><legend>Datos que pueden publicarse en la ficha del mapa</legend>
       <p class="hint">${minimal() ? 'La entidad aún no ha aceptado la ficha: sin su permiso solo se publican estos datos, y un solo enlace. Lo demás se guarda como privado, y la entidad decidirá qué enseñar. ' : ''}Lo que no esté marcado queda privado. El nombre y el tipo se publican siempre. Solo salen los datos que tiene la ficha: si rellenan otro, aparece aquí${minimal() ? '' : ' sin marcar'}.</p>${pubOptions.map(([k, l]) =>
      `<label data-pub="${esc(k)}"><input type="checkbox" name="public" value="${esc(k)}" ${pub.has(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
       <p class="hint" id="ed-pub-kept" hidden></p>
       <p class="hint" id="ed-pub-none" hidden>La ficha aún no tiene datos que publicar aparte del nombre y el tipo.</p></fieldset>
     <h3 class="wide sec">Quién lleva la ficha</h3>
     <label>Nombre de contacto <small>(solo equipo)</small><input name="contributor_name" value="${esc(current.contributor_name ?? '')}"></label>
     <label>${noAnswer(current) ? 'Correo de contacto de la entidad <small>(solo equipo: para escribirle y para que entre en Mi ficha)</small>' : 'Correo para entrar en Mi ficha <small>(solo equipo)</small>'}<input type="email" name="contributor_email" value="${esc(current.contributor_email ?? '')}"></label>
     <label class="wide">Notas internas de verificación<textarea name="verification_notes">${esc(current.verification_notes ?? '')}</textarea></label>`;

  t.fields.filter(usesPicker).forEach((f) =>
    $(`#ed-fields [data-picker="${CSS.escape(f.key)}"]`).replaceWith(pickerFor(f, data[f.key])));

  $('#ed-fields [name="type"]').onchange = (ev) => {
    Object.assign(current, readForm());
    current.type = ev.target.value;
    renderEditorFields();
  };

  window.AVPlace.connect({
    area: $('#ed-area'), town: $('#ed-town'), townBox: $('#ed-town').closest('label'),
    input: $('#ed-fields [name="location_id"]'), locations, valueOf: (l) => l.id, placeholder: '—'
  });
  connectPoint(t);
  syncPublishable(false);
  warnLinks();
}

// «Datos que pueden publicarse»: solo los que tiene la ficha. Un dato vacío
// no se ofrece y se desmarca, para que al rellenarlo luego no se publique
// sin que nadie lo decida: aparece sin marcar.
const LINK_ON = TEAM_LINKS.map((k) => `[name="public"][value="${k}"]:checked`).join();
function syncPublishable(ready = true) {
  const box = $('#ed-fields');
  if (!box?.querySelector('[data-pub]')) return;
  const r = readForm();
  const has = (k) => k === 'island' ? !!r.location_id
    : k === 'location' ? !!(r.locality || r.lat !== null)
    : k === 'img' ? !!(current?.img || $('#ed-file')?.files?.length)
    : r.data[k] !== undefined;
  let shown = 0;
  box.querySelectorAll('[data-pub]').forEach((label) => {
    const input = label.querySelector('input');
    const filled = has(label.dataset.pub);
    // De oficio, los datos mínimos sí nacen marcados; de los enlaces, solo uno.
    if (filled && label.hidden && minimal() && ready) {
      input.checked = !TEAM_LINKS.includes(label.dataset.pub) || !box.querySelector(LINK_ON);
    }
    if (!filled) input.checked = false;
    label.hidden = !filled;
    input.disabled = !filled;
    shown += filled;
  });
  $('#ed-pub-none').hidden = shown > 0;
  const kept = minimal() ? typeOf(r.type).fields.filter((f) => f.public !== false && !TEAM_PUBLIC.includes(f.key) && r.data[f.key] !== undefined) : [];
  $('#ed-pub-kept').hidden = !kept.length;
  $('#ed-pub-kept').textContent = kept.length ? `Guardados sin publicar: ${kept.map((f) => f.label).join(', ')}.` : '';
}
// Un enlace o un teléfono que en el mapa no va a funcionar se dice aquí, junto
// a su campo. Es un aviso: se puede guardar igual.
function warnLinks() {
  for (const f of typeOf(current.type).fields) {
    const box = $(`#ed-fields [data-warn="${CSS.escape(f.key)}"]`);
    const text = box ? linkProblem(f, $(`#ed-fields [name="data.${CSS.escape(f.key)}"]`)?.value) : '';
    if (box && box.textContent !== text) box.textContent = text;
  }
}
$('#ed-fields').addEventListener('change', warnLinks);
$('#ed-fields').addEventListener('input', () => syncPublishable());
$('#ed-fields').addEventListener('change', (ev) => {
  if (ev.target.name !== 'public') { syncPublishable(); return; }
  if (!minimal() || !ev.target.checked || !TEAM_LINKS.includes(ev.target.value)) return;
  $$('#ed-fields [name="public"]:checked').forEach((i) => { if (i !== ev.target && TEAM_LINKS.includes(i.value)) i.checked = false; });
});
$('#ed-file')?.addEventListener('change', () => syncPublishable());

function openEditor(item) {
  current = item
    ? { ...item, data: { ...(item.data || {}) } }
    : { type: types[0]?.slug, data: {}, private_fields: [], status: 'active', verification_status: 'pending', source: 'manual' };
  if (!types.length) { alert('Primero crea al menos un tipo en la pestaña Tipos.'); return; }
  $('#ed-title').textContent = item ? item.name : 'Nuevo elemento';
  renderEditorFields();
  const img = imageUrl(current.img);
  if (img) { $('#ed-img').src = img; $('#ed-img').alt = 'Imagen de ' + (current.name || ''); }
  else { $('#ed-img').removeAttribute('src'); $('#ed-img').alt = ''; }
  $('#ed-facts').innerHTML = item ? [
    ['ID', item.id],
    ['Estado', item.verification_status + ' / ' + item.status],
    ['Ubicación escrita', item.location_text],
    ['Quién lo dio de alta', [item.contributor_name, item.contributor_email].filter(Boolean).join(' · ')],
    ['Origen', item.source === 'team' ? 'De oficio (la añadió el equipo)' : item.source],
    ['Fuente', item.source === 'team' ? item.source_reference : ''],
    ['Alta', new Date(item.created_at).toLocaleString(cfg.locale || 'es')],
    ['Verificado', item.verified_at ? new Date(item.verified_at).toLocaleString(cfg.locale || 'es') : ''],
    ['Pendiente de corregir', item.returned_at
      ? `Devuelta el ${new Date(item.returned_at).toLocaleString(cfg.locale || 'es')}. Observaciones: ${item.return_note || ''}` : '']
  ].filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') +
    permitFacts(item) +
    `<dt>Cerca (2 km)</dt><dd><button type="button" id="ed-near" class="linklike">Ver qué hay cerca</button><span id="ed-near-out"></span></dd>` : '';
  $('#ed-near')?.addEventListener('click', showNear);
  $('#ed-file').value = '';
  flash($('#ed-msg'), '');
  $('#ed-verify').hidden = noAnswer(current) || current.verification_status === 'verified' && current.status === 'active';
  $('#ed-reject').hidden = !item || current.verification_status === 'rejected';
  // Las de oficio sin respuesta van a la entidad, por correo o con el enlace para copiar.
  const toEntity = isUnclaimed(current) && me?.role === 'admin';
  $('#ed-share').hidden = !item || !toEntity;
  $('#ed-return').hidden = !item || current.verification_status === 'rejected'
    || (noAnswer(current) ? !toEntity : !String(current.contributor_email || '').trim());
  $('#ed-hide').textContent = current.status === 'active' ? 'Ocultar ficha' : 'Volver a mostrar';
  $('#ed-hide').hidden = !item;
  $('#ed-delete').hidden = !item || me?.role !== 'admin' || !isHidden(item);
  $('#ed-merge').hidden = !item || me?.role !== 'admin';
  renderProposal();
  renderHistory();
  $('#editor').showModal();
  tv.open(current);
}

// ---------- Cambios propuestos (mi-ficha/) ----------
function renderProposal() {
  const box = $('#ed-changes');
  const p = current.id ? proposals.get(current.id) : null;
  box.hidden = !p;
  if (!p) { box.innerHTML = ''; return; }
  const when = new Date(p.updated_at).toLocaleString(cfg.locale || 'es', { dateStyle: 'long', timeStyle: 'short' });
  const rejected = current.verification_status === 'rejected';
  box.innerHTML = `<h3>Cambios por revisar</h3>
    <p class="hint">Propuestos el ${esc(when)}. ${rejected ? 'La ficha está rechazada: si los aprueban, quedará verificada.' : 'En el mapa se sigue viendo la versión anterior.'}</p>
    ${renderChanges(p.changes, { fields: typeOf(current.type).fields, imageUrl, item: current })}
    <label>Nota para quien lleva la ficha (opcional) <textarea id="chg-note" maxlength="1000"></textarea></label>
    <div class="row-end"><span id="chg-msg" class="msg" role="status"></span>
      <button type="button" class="danger" data-review="no">No aprobar</button>
      <button type="button" class="primary" data-review="yes">Aprobar cambios</button></div>`;
}

$('#ed-changes').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-review]');
  if (!b) return;
  const approve = b.dataset.review === 'yes';
  const p = proposals.get(current.id);
  const buttons = $$('#ed-changes [data-review]');
  buttons.forEach((x) => { x.disabled = true; });
  flash($('#chg-msg'), 'Guardando…');
  const { error } = await sb.rpc('review_item_change', {
    p_change: p.id, p_approve: approve, p_updated_at: p.updated_at, p_note: $('#chg-note').value
  });
  if (error) {
    flash($('#chg-msg'), error.message, 'err');
    buttons.forEach((x) => { x.disabled = false; });
    return;
  }
  if (p.changes.img) {
    if (approve) await adoptPendingImage(current.id, current.img);
    else await removeStored(p.changes.img.to, 'pending/');
  }
  const id = current.id;
  await closeAndRefresh();
  // Con un vídeo nuevo hay que comprobar su duración para la TV.
  if (approve && p.changes['data.video']) openEditor(entities.find((e) => e.id === id));
});

const CHANGE_STATUS = {
  approved: 'Aprobados', rejected: 'No aprobados', applied: 'Aplicados al momento', cancelled: 'Descartados por la persona'
};

async function renderHistory() {
  const box = $('#ed-history');
  box.hidden = true;
  box.open = false;
  if (!current.id) return;
  const id = current.id;
  const { data } = await sb.from('item_changes').select('*').eq('item_id', id).neq('status', 'pending')
    .order('created_at', { ascending: false }).limit(20);
  if (!data?.length || current.id !== id) return;
  box.innerHTML = `<summary>Cambios anteriores (${data.length})</summary>` + data.map((h) =>
    `<h4 class="when">${esc(CHANGE_STATUS[h.status])} · ${esc(new Date(h.reviewed_at || h.updated_at).toLocaleString(cfg.locale || 'es', { dateStyle: 'long', timeStyle: 'short' }))}</h4>
     ${h.review_note ? `<p class="hint">Nota: ${esc(h.review_note)}</p>` : ''}
     ${renderChanges(h.changes, { fields: typeOf(current.type).fields, imageUrl })}`).join('');
  box.hidden = false;
}

async function showNear() {
  const out = $('#ed-near-out');
  out.textContent = ' Buscando…';
  const { data, error } = await sb.rpc('items_near', { p_item: current.id, p_radius_m: 2000 });
  if (error) { out.textContent = ' ' + error.message; return; }
  out.innerHTML = data.length
    ? '<ul class="near">' + data.map((n) => `<li><a href="#/item/${esc(n.id)}">${esc(n.name)}</a> · ${esc(typeOf(n.type).label)} · ${n.distance_m < 1000 ? n.distance_m + ' m' : (n.distance_m / 1000).toFixed(1) + ' km'}</li>`).join('') + '</ul>'
    : ' Nada a menos de 2 km.';
}

function readForm() {
  const form = $('#edit-form');
  const fd = new FormData(form);
  const t = typeOf(fd.get('type') || current.type);
  const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : null; };
  const data = {};
  t.fields.forEach((f) => {
    const name = 'data.' + f.key;
    let v;
    if (f.type === 'multiselect') v = fd.getAll(name);
    else {
      v = fd.get(name);
      v = typeof v === 'string' ? v.trim() : v;
      if (f.type === 'number') v = num(v);
      if (f.type === 'boolean') v = v === 'true' ? true : v === 'false' ? false : null;
    }
    if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) data[f.key] = v;
  });
  const locId = fd.get('location_id') ? Number(fd.get('location_id')) : null;
  const loc = locations.find((l) => l.id === locId);
  return {
    name: String(fd.get('name') || '').trim(),
    type: t.slug,
    location_id: locId,
    area: loc?.area || null,
    locality: loc?.locality || null,
    lat: num(fd.get('lat')),
    lon: num(fd.get('lon')),
    data,
    // De oficio, un dato mínimo que aún falta sigue siendo publicable: puede
    // llegar después con el Excel, como el logo.
    public_fields: [...fd.getAll('public'), ...(minimal()
      ? $$('#ed-fields [name="public"]:disabled').map((i) => i.value).filter((k) => !TEAM_LINKS.includes(k)) : [])],
    contributor_name: String(fd.get('contributor_name') || '').trim() || null,
    contributor_email: String(fd.get('contributor_email') || '').trim() || null,
    verification_notes: String(fd.get('verification_notes') || '').trim() || null
  };
}

async function save(extra = {}) {
  const msg = $('#ed-msg');
  const patch = { ...readForm(), ...tv.patch(), ...extra };
  if (!patch.name) { flash(msg, 'El nombre es obligatorio.', 'err'); return false; }
  const missing = typeOf(patch.type).fields.filter((f) => f.required && patch.data[f.key] === undefined).map((f) => f.label);
  if (missing.length) { flash(msg, 'Falta: ' + missing.join(', '), 'err'); return false; }
  if ((patch.lat === null) !== (patch.lon === null)) { flash(msg, 'Pon latitud y longitud, o ninguna.', 'err'); return false; }
  flash(msg, 'Guardando…');

  let id = current.id;
  if (id) {
    // Solo si nadie la ha cambiado desde que se abrió (p. ej. desde Mi ficha).
    const { data, error } = await sb.from('items').update(patch).eq('id', id)
      .eq('updated_at', current.updated_at).select('updated_at');
    if (error) { flash(msg, error.message, 'err'); return false; }
    if (!data.length) { flash(msg, 'Alguien ha cambiado esta ficha mientras la tenían abierta. Ciérrenla y vuelvan a abrirla.', 'err'); return false; }
    current.updated_at = data[0].updated_at;
  } else {
    const { data, error } = await sb.from('items').insert({ ...patch, source: 'manual' }).select('id, updated_at').single();
    if (error) { flash(msg, error.message, 'err'); return false; }
    id = data.id;
    current.updated_at = data.updated_at;
    // Alta manual: queda constancia de quién la autoriza.
    if (typeOf(patch.type).requires_publication_consent) {
      await sb.from('consents').insert({
        item_id: id, purpose: 'publication', status: 'granted', source: 'manual',
        recorded_by: session.user.email, notes: 'Alta manual desde el panel'
      });
    }
  }

  const tvError = await tv.saveConsent(id);
  if (tvError) { current.id = id; flash(msg, 'Datos guardados, pero no el permiso de la TV: ' + tvError.message, 'err'); return false; }

  const file = $('#ed-file').files[0];
  if (file) {
    const ext = (file.name.split('.').pop() || 'webp').toLowerCase().replace('jpeg', 'jpg');
    const path = `${id}/logo.${ext}`;
    const up = await sb.storage.from(BUCKET).upload(path, file, { upsert: true, contentType: file.type });
    if (up.error) { flash(msg, 'Datos guardados, pero la imagen falló: ' + up.error.message, 'err'); return false; }
    await sb.from('items').update({ img: path }).eq('id', id);
  }

  current.id = id;
  return true;
}

// Al verificar, la imagen subida desde el formulario (pending/…) se mueve
// a <id>/logo.<ext>. Si sustituye a otra lleva un nombre nuevo, para que los
// navegadores no sigan mostrando la anterior, y la anterior se borra.
function storedPath(img) {
  // Acepta la ruta o la URL pública completa de este bucket.
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  if (!img) return '';
  if (img.startsWith(cfg.supabaseUrl) && img.includes(marker)) return decodeURIComponent(img.split(marker)[1]);
  return /^https?:/i.test(img) ? '' : img;
}

async function removeStored(img, prefix) {
  const path = storedPath(img);
  if (path.startsWith(prefix)) await sb.storage.from(BUCKET).remove([path]);
}

async function adoptPendingImage(id, previous = null) {
  const { data } = await sb.from('items').select('img').eq('id', id).single();
  const img = storedPath(data?.img);
  if (!img.startsWith('pending/')) return;
  const ext = img.split('.').pop();
  const target = previous ? `${id}/logo-${Date.now().toString(36)}.${ext}` : `${id}/logo.${ext}`;
  if (!previous) await sb.storage.from(BUCKET).remove([target]);
  const { error } = await sb.storage.from(BUCKET).move(img, target);
  if (error) return;
  await sb.from('items').update({ img: target }).eq('id', id);
  if (previous) await removeStored(previous, `${id}/`);
}

async function closeAndRefresh() {
  $('#editor').close();
  await loadEntities();
  // Se abrió desde «Fichas de oficio»: su lista también cambia.
  if (!$('#view-team-items').hidden) await teamItems.load();
}

$('#ed-close').onclick = () => $('#editor').close();
$('#editor').addEventListener('close', () => {
  tv.close();
  // Al cerrar una ficha abierta por su enlace, la dirección vuelve a ser la del menú.
  if (!$('#editor').open && currentView && /^#\/(item|entity)\//.test(location.hash)) setHash(currentView);
});
$('#ed-save').onclick = async () => { if (await save()) closeAndRefresh(); };
$('#ed-verify').onclick = async () => {
  if (!(await save({ verification_status: 'verified', status: 'active', returned_at: null }))) return;
  await adoptPendingImage(current.id);
  closeAndRefresh();
};
$('#ed-hide').onclick = async () => {
  if (await save({ status: current.status === 'active' ? 'hidden' : 'active' })) closeAndRefresh();
};
$('#ed-delete').onclick = () => actions.openDelete([current]);
$('#ed-merge').onclick = () => actions.openMerge(current);
$('#ed-reject').onclick = async () => {
  if (!confirm('¿Rechazar esta alta? No aparecerá en el mapa. Puedes cambiarlo después.')) return;
  if (await save({ verification_status: 'rejected', returned_at: null })) closeAndRefresh();
};
$('#ed-share').onclick = () => teamItems.openShare(current);
$('#ed-return').onclick = async () => {
  const team = isUnclaimed(current);
  $('#ret-own').hidden = team;
  $('#ret-team').hidden = !team;
  if (team) {
    $('#ret-team').innerHTML = await teamItems.aboutReturn(current);
    $('#ret-go').textContent = current.contributor_email ? 'Enviar observaciones' : 'Guardar y ver el mensaje';
  } else $('#ret-go').textContent = 'Enviar observaciones';
  $('#ret-to').textContent = current.contributor_email;
  $('#ret-note').value = current.returned_at ? current.return_note || '' : '';
  flash($('#ret-msg'), '');
  $('#ret-dialog').showModal();
  $('#ret-note').focus();
};
$('#ret-dialog').addEventListener('click', (ev) => { if (ev.target.closest('[data-close]')) $('#ret-dialog').close(); });
$('#ret-go').onclick = async () => {
  const note = $('#ret-note').value.trim();
  if (!note) { flash($('#ret-msg'), 'Escriban qué hay que corregir.', 'err'); return; }
  $('#ret-go').disabled = true;
  if (isUnclaimed(current)) {
    try {
      const { result, to } = await teamItems.sendBack(current, note);
      $('#ret-dialog').close();
      const id = current.id;
      await closeAndRefresh();
      if (result === 'noted') teamItems.openShare(entities.find((e) => e.id === id));
      else {
        const text = result === 'sent' ? `Observaciones enviadas a ${to}.` : `El servicio de correo no ha respondido y no sabemos si salió el correo a ${to}. Queda apuntado como enviado.`;
        flash($($('#view-team-items').hidden ? '#list-msg' : '#ti-msg'), text, result === 'sent' ? 'ok' : 'err');
      }
    } catch (err) { flash($('#ret-msg'), err.message, 'err'); }
    $('#ret-go').disabled = false;
    return;
  }
  const { error } = await sb.rpc('return_item', { p_item: current.id, p_note: note });
  $('#ret-go').disabled = false;
  if (error) { flash($('#ret-msg'), error.message, 'err'); return; }
  $('#ret-dialog').close();
  closeAndRefresh();
};

// ---------- Ubicaciones ----------
const placeName = (l) => (l.level === 'locality' && l.locality) || l.label;

async function loadLocations() {
  const { data } = await sb.from('locations').select('*');
  // Primero la región; después cada zona seguida de sus localidades.
  const rank = { region: 0, area: 1, locality: 2 };
  const { compare } = new Intl.Collator(cfg.locale || 'es');
  locations = (data || []).sort((a, b) =>
    (b.level === 'region') - (a.level === 'region')
    || compare(a.area || '', b.area || '')
    || rank[a.level] - rank[b.level]
    || compare(placeName(a), placeName(b)));
}

function renderLocations() {
  const lv = { locality: 'Localidad', area: 'Zona', region: 'Región' };
  $('#loc-body').innerHTML = locations.map((l) => `<tr>
    <td>${esc(placeName(l))}${l.is_default ? ' <span class="badge b-verified">por defecto</span>' : ''}</td>
    <td>${esc(l.area)}</td><td>${esc(l.layer)}</td><td>${esc(lv[l.level])}</td>
    <td>${l.lat.toFixed(4)}</td><td>${l.lon.toFixed(4)}</td>
    <td>${me?.role === 'admin' && !l.is_default ? `<button data-del="${l.id}" class="danger">Borrar</button>` : ''}</td></tr>`).join('');
  $('#loc-form').hidden = me?.role !== 'admin';
}

$('#loc-body').addEventListener('click', async (ev) => {
  const id = ev.target.dataset.del;
  if (!id || !confirm('¿Borrar esta ubicación? Las entidades que la usan pasarán a la ubicación por defecto.')) return;
  const { error } = await sb.from('locations').delete().eq('id', id);
  if (error) alert(error.message);
  await loadLocations(); renderLocations();
});

$('#loc-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  const row = Object.fromEntries(fd.entries());
  row.lat = Number(String(row.lat).replace(',', '.'));
  row.lon = Number(String(row.lon).replace(',', '.'));
  row.locality = row.level === 'locality' ? row.label : null;
  row.area = row.area || (row.level === 'area' ? row.label : null);
  const { error } = await sb.from('locations').insert(row);
  if (error) { alert(error.message); return; }
  ev.target.reset();
  await loadLocations(); renderLocations();
});

// ---------- Equipo ----------
async function loadTeam() {
  const { data, error } = await sb.rpc('list_staff');
  if (error) { $('#team-body').innerHTML = `<tr><td colspan="3">${esc(error.message)}</td></tr>`; return; }
  const roles = { admin: 'Administración', verifier: 'Verificador/a', agenda: 'Agenda' };
  $('#team-body').innerHTML = data.map((s) => `<tr><td>${esc(s.email)}</td><td>${esc(roles[s.role])}</td>
    <td>${esc(new Date(s.created_at).toLocaleDateString(cfg.locale || 'es'))}</td></tr>`).join('');
  $('#team-form').hidden = me?.role !== 'admin';
}

$('#team-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  const { error } = await sb.rpc('add_staff_by_email', { p_email: fd.get('email'), p_role: fd.get('role') });
  if (error) { alert(error.message); return; }
  ev.target.reset();
  loadTeam();
});

// ---------- Difusión ----------
// Tabla public.announcements: la rellena la base de datos al verificar.
const CHANNEL = { social: 'Redes sociales', whatsapp: 'WhatsApp', newsletter: 'Correo' };
const ANN_STATUS = { draft: 'Por revisar', approved: 'Aprobada', published: 'Publicada', failed: 'Error', skipped: 'Descartada' };
let announcements = [];
let settings = null;

// Los selectores de hora van de 5 en 5 minutos (step=300). Una hora guardada
// que no cae en múltiplo de 5 se muestra redondeada hacia atrás, para que el
// navegador no impida guardar.
const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(Math.floor(new Date(iso).getTime() / 300000) * 300000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

async function loadOutreachCount() {
  const { count, error } = await sb.from('announcements').select('id', { count: 'exact', head: true })
    .eq('status', 'draft').eq('channel', 'social');
  if (error) { $('#ad-nav [data-view="outreach"]').hidden = true; return; }
  $('#ad-n-outreach').textContent = count || '';
}

async function loadOutreach() {
  const box = $('#out-list');
  box.innerHTML = '<p class="empty">Cargando…</p>';
  const status = $('#out-filter').value;
  const channel = $('#out-channel').value;
  let q = sb.from('announcements').select('*').eq('status', status).order('scheduled_for', { ascending: true, nullsFirst: false });
  q = q.eq('channel', channel || 'social');
  const { data, error } = await q;
  if (error) {
    box.innerHTML = `<p class="empty">La difusión aún no está activada en esta base de datos (${esc(error.message)}).</p>`;
    return;
  }
  announcements = data;
  loadOutreachCount();
  if (!data.length) { box.innerHTML = '<p class="empty">Nada por aquí.</p>'; return; }
  const names = new Map(entities.map((e) => [e.id, e.name]));
  box.innerHTML = data.map((a) => {
    const editable = a.status === 'draft' || a.status === 'approved';
    const results = a.results && Object.keys(a.results).length ? `<pre>${esc(JSON.stringify(a.results, null, 2))}</pre>` : '';
    return `<article class="ann" data-id="${a.id}">
      <header>
        <strong>${esc(names.get(a.item_id) || a.item_id)}</strong>
        <span class="badge">${esc(CHANNEL[a.channel] || a.channel)}</span>
        <span class="badge b-${esc(a.status)}">${esc(ANN_STATUS[a.status] || a.status)}</span>
        <button data-act="open" class="ghost" title="Abrir ficha">↗</button>
      </header>
      ${a.channel === 'social' ? welcomePicture(entities.find((e) => e.id === a.item_id), a.item_id) : ''}
      <textarea data-f="body" rows="6" ${editable ? '' : 'readonly'}>${esc(a.body)}</textarea>
      <div class="row">
        ${a.channel === 'social' ? `<label>Publicar el <input type="datetime-local" step="300" data-f="scheduled_for" value="${esc(toLocalInput(a.scheduled_for))}" ${editable ? '' : 'readonly'}></label>` : ''}
        <button data-act="copy">Copiar texto</button>
        ${a.channel === 'social' ? '<button data-act="networks">Ver cómo queda en cada red</button>' : ''}
        ${a.channel !== 'newsletter' ? '<button data-act="mentions">Copiar menciones de Instagram</button>' : ''}
        ${editable ? '<button data-act="save">Guardar</button>' : ''}
        ${a.status === 'draft' ? '<button data-act="approve" class="primary">Aprobar</button>' : ''}
        ${a.channel === 'social' && editable ? '<button data-act="now">Publicar ahora</button>' : ''}
        ${editable ? '<button data-act="skip" class="danger">Descartar</button>' : ''}
        ${a.channel !== 'newsletter' && editable ? '<button data-act="rebuild" title="Vuelve a escribir el texto con la plantilla de Ajustes">Rehacer con la plantilla</button>' : ''}
        ${['approved', 'failed', 'skipped'].includes(a.status) ? '<button data-act="retry">Volver a «Por revisar»</button>' : ''}
      </div>
      ${a.status === 'approved' && a.channel === 'social' ? `<p class="hint">${whenHint(a.scheduled_for)}</p>` : ''}
      ${a.error ? `<p class="msg err">${esc(a.error)}</p>` : ''}
      ${a.published_at ? `<p class="hint">Publicada el ${esc(new Date(a.published_at).toLocaleString(cfg.locale || 'es'))}</p>` : ''}
      ${results}
      <div class="networks" hidden></div>
      <div class="mentions" hidden></div>
    </article>`;
  }).join('');
  box.querySelectorAll('img.ann-pic').forEach((img) => img.addEventListener('error', () => picFallback(img)));
}

// La imagen que acompaña a la bienvenida en las redes: la tarjeta de la
// ficha (su imagen y el mapa) que se genera al publicar la web; si aún no
// está, la imagen de la ficha; si tampoco, sale solo el texto.
function welcomePicture(item, id) {
  const own = item?.img && (item.public_fields || []).includes('img') ? imageUrl(item.img) : '';
  const notes = [];
  if (item && !item.img) notes.push('La ficha no tiene imagen propia: la tarjeta lleva solo el mapa.');
  else if (item && !own) notes.push('La imagen de la ficha no está marcada como pública: no sale ni en la tarjeta ni en las redes.');
  const card = cfg.shareUrl
    ? `${cfg.shareUrl.replace(/\/*$/, '/')}${encodeURIComponent(id)}/tarjeta.jpg?v=${encodeURIComponent(item?.content_updated_at || '')}`
    : own;
  if (!card) {
    return `<p class="hint">Sin imagen: saldrá solo el texto (en Pixelfed no sale). ${esc(notes.join(' '))}</p>`;
  }
  return `<figure class="ann-figure">
      <img class="ann-pic" src="${esc(card)}" data-own="${esc(own)}" alt="Imagen que saldrá con la bienvenida" loading="lazy">
      <figcaption class="hint">${cfg.shareUrl ? 'Imagen que saldrá en las redes.' : 'Imagen de la ficha.'} ${esc(notes.join(' '))}</figcaption>
    </figure>`;
}

const NET_LABEL = { bsky: 'Bluesky', mastodon: 'Mastodon', pixelfed: 'Pixelfed', telegram: 'Telegram (canal)', telegram_welcome: 'Telegram (grupo Bienvenida)' };

function renderNetworks(p) {
  const rows = p.networks.map((n) => {
    const notes = [];
    if (!n.enabled) notes.push('sin conectar: no sale');
    if (n.skipped) notes.push(`no sale: ${n.skipped}`);
    if (!n.own) notes.push('la ficha no tiene ninguna red pública con la que nombrarla');
    notes.push(n.no_mentions
      ? 'sin comentarios con menciones a otras fichas'
      : `${n.mentions} ficha(s) mencionada(s) en comentarios`);
    notes.push(`${[...n.text].length} de ${n.limit} caracteres`);
    return `<details ${n.enabled ? 'open' : ''}><summary><strong>${esc(NET_LABEL[n.network] || n.network)}</strong>
      <span class="hint">${esc(notes.join(' · '))}</span></summary>
      <pre>${esc(n.text)}</pre></details>`;
  }).join('');
  const card = p.card ? '' : '<p class="hint">La tarjeta con el mapa aún no está lista: el enlace va al mapa y la imagen será la de la ficha si llega a tiempo.</p>';
  return card + rows;
}

function picFallback(img) {
  const note = img.closest('figure').querySelector('figcaption');
  if (img.dataset.own && img.src !== img.dataset.own) {
    img.src = img.dataset.own;
    note.textContent = 'La tarjeta con el mapa aún no está lista (se prepara al publicar la web, en unos minutos). La bienvenida la espera hasta 30 minutos; si no llega, sale con esta imagen.';
  } else {
    img.hidden = true;
    note.textContent = 'Aún no hay imagen. La bienvenida espera a la tarjeta de la ficha hasta 30 minutos; si no llega, sale solo el texto (y en Pixelfed no sale).';
  }
}

// Cuándo saldrá una bienvenida aprobada. La tarea de GitHub que publica
// se lanza cada 15 minutos sobre el papel, pero GitHub a veces la retrasa
// horas: «Publicar ahora» no depende de ella.
function whenHint(iso) {
  const t = iso ? new Date(iso) : null;
  if (t && t > new Date()) return `Saldrá a partir del ${esc(t.toLocaleString(cfg.locale || 'es', { dateStyle: 'full', timeStyle: 'short' }))}. Para que salga ya, pulsen «Publicar ahora».`;
  return 'Ya le toca: sale en la próxima pasada automática (cada 5 minutos). Si espera a la tarjeta de la ficha, puede tardar hasta 30 minutos; «Ver cómo queda en cada red» dice si la tarjeta está lista.';
}

async function publishNow(a, patch, btn) {
  btn.disabled = true; btn.textContent = 'Publicando…';
  const { error } = await sb.from('announcements')
    .update({ ...patch, status: 'approved', scheduled_for: new Date().toISOString() }).eq('id', a.id);
  if (error) { alert(error.message); loadOutreach(); return; }
  const { data, error: err2 } = await sb.functions.invoke('announce', { body: {} });
  if (err2) {
    alert('Queda aprobada para ya, pero no se pudo lanzar la publicación: ' + err2.message);
  } else {
    const r = (data?.social || [])[0] || {};
    if (r.waiting) alert(`Queda aprobada para ya. Aún no sale porque la ${r.waiting}; saldrá en la próxima publicación automática.`);
    else if (r.errors?.length) alert('Error al publicar:\n' + r.errors.join('\n'));
    else if (r.item_id && r.item_id !== a.item_id) alert('Había otra bienvenida antes en la cola y ha salido esa. Esta saldrá en la siguiente publicación.');
  }
  loadOutreach();
}

const copy = async (text, btn) => {
  try { await navigator.clipboard.writeText(text); } catch { prompt('Copia el texto:', text); return; }
  const old = btn.textContent; btn.textContent = '¡Copiado!'; setTimeout(() => { btn.textContent = old; }, 1500);
};

// Si la ficha ya tiene página para compartir, el texto copiado lleva ese
// enlace: es el que enseña su imagen en WhatsApp y en las redes.
async function withShareLink(text, id) {
  if (!cfg.shareUrl) return text;
  const url = `${cfg.shareUrl.replace(/\/*$/, '/')}${id}/`;
  const ready = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false);
  return ready ? text.replace(new RegExp(`https?://\\S+[?&](?:item|id)=${id}(?![\\w-])`, 'g'), url) : text;
}

$('#out-filter').addEventListener('change', loadOutreach);
$('#out-channel').addEventListener('change', loadOutreach);
$('#out-list').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const card = btn.closest('.ann');
  const a = announcements.find((x) => String(x.id) === card.dataset.id);
  const body = card.querySelector('[data-f="body"]').value;
  const when = card.querySelector('[data-f="scheduled_for"]')?.value;
  const patch = { body };
  if (when !== undefined) patch.scheduled_for = when ? new Date(when).toISOString() : null;
  const update = async (extra) => {
    const { error } = await sb.from('announcements').update({ ...patch, ...extra }).eq('id', a.id);
    if (error) alert(error.message); else loadOutreach();
  };
  switch (btn.dataset.act) {
    case 'open': { const e = entities.find((x) => x.id === a.item_id); if (e) openEditor(e); break; }
    case 'copy': copy(await withShareLink(body, a.item_id), btn); break;
    case 'save': update({}); break;
    case 'approve': update({ status: 'approved' }); break;
    case 'now':
      if (confirm('¿Publicar ya esta bienvenida en las redes conectadas? No se puede deshacer desde aquí.')) publishNow(a, patch, btn);
      break;
    case 'skip': update({ status: 'skipped' }); break;
    case 'retry': update({ status: 'draft', error: null }); break;
    case 'rebuild': {
      if (body.trim() && !confirm('¿Rehacer el texto con la plantilla de Ajustes? Se pierden los retoques a mano.')) break;
      const { error } = await sb.rpc('rebuild_welcome', { announcement_id: a.id });
      if (error) alert(error.message); else loadOutreach();
      break;
    }
    case 'networks': {
      // Guarda el texto tal cual está y pide a la función que publica cómo
      // quedaría en cada red (mismas reglas, sin publicar nada).
      const box = card.querySelector('.networks');
      btn.disabled = true; btn.textContent = 'Preparando…';
      if (a.status === 'draft' || a.status === 'approved') {
        const { error } = await sb.from('announcements').update(patch).eq('id', a.id);
        if (error) { alert(error.message); btn.disabled = false; btn.textContent = 'Ver cómo queda en cada red'; return; }
      }
      const { data, error } = await sb.functions.invoke('announce', { body: { action: 'social_preview', id: a.id } });
      btn.disabled = false; btn.textContent = 'Ver cómo queda en cada red';
      const p = data?.preview;
      if (error || !p || p.error) { alert('No se pudo preparar la vista: ' + (p?.error || error?.message || 'sin respuesta')); return; }
      box.innerHTML = renderNetworks(p);
      box.hidden = false;
      break;
    }
    case 'mentions': {
      const box = card.querySelector('.mentions');
      const { data, error } = await sb.rpc('social_mentions', { network: 'instagram', exclude_item: a.item_id });
      if (error) { alert(error.message); return; }
      if (!settings) settings = (await sb.from('settings').select('*').single()).data;
      const per = settings?.social_mentions_per_comment || 10;
      const handles = data.map((m) => '@' + m.handle.replace(/^@/, ''));
      if (!handles.length) { box.innerHTML = '<p class="hint">Ninguna ficha verificada tiene Instagram todavía.</p>'; box.hidden = false; return; }
      const blocks = [];
      for (let i = 0; i < handles.length; i += per) blocks.push(handles.slice(i, i + per).join(' '));
      box.innerHTML = `<p class="hint">${handles.length} cuentas en ${blocks.length} comentario(s):</p>` +
        blocks.map((b, i) => `<div><code>${esc(b)}</code><button type="button" data-copy="${i}">Copiar ${i + 1}</button></div>`).join('');
      box.hidden = false;
      box.onclick = (e2) => { const i = e2.target.dataset.copy; if (i !== undefined) copy(blocks[i], e2.target); };
      break;
    }
  }
});

// ---------- Ajustes ----------
async function loadSettings() {
  const { data, error } = await sb.from('settings').select('*').single();
  if (error) { flash($('#set-msg'), error.message, 'err'); return; }
  settings = data;
  const f = $('#settings-form');
  Array.from(f.elements).forEach((el) => {
    if (!el.name) return;
    const has = Object.prototype.hasOwnProperty.call(data, el.name);
    (el.closest('label') || el).hidden = !has;
    if (!has) return;
    const v = data[el.name];
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = Array.isArray(v) ? v.join(', ') : (v ?? '');
  });
  $('#set-last-sent').textContent = data.newsletter_last_sent_at
    ? new Date(data.newsletter_last_sent_at).toLocaleString(cfg.locale || 'es') : 'ninguno';
}

async function saveSettings() {
  const patch = {};
  Array.from($('#settings-form').elements).forEach((el) => {
    if (!el.name || !settings || !Object.prototype.hasOwnProperty.call(settings, el.name)) return;
    if (el.type === 'checkbox') patch[el.name] = el.checked;
    else if (el.type === 'number') patch[el.name] = el.value === '' ? null : Number(el.value);
    else if (el.name === 'newsletter_list_ids') patch[el.name] = el.value.split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite);
    else patch[el.name] = el.value.trim() === '' ? null : el.value.trim();
  });
  // Sin permiso de administración no da error, pero no cambia ninguna fila.
  const { data, error } = await sb.from('settings').update(patch).eq('id', true).select('id');
  if (error || !data.length) {
    flash($('#set-msg'), error?.message || 'Solo la administración puede cambiar los ajustes.', 'err');
    return false;
  }
  flash($('#set-msg'), 'Guardado.', 'ok');
  await loadSettings();
  return true;
}

$('#settings-form').addEventListener('submit', (ev) => { ev.preventDefault(); saveSettings(); });

// Boletín: ver cómo queda (con la carta tal como está escrita, sin guardar)
// y volver a escribir el borrador que ya está en Brevo.
async function newsletterAction(body) {
  const { data, error } = await sb.functions.invoke('announce', { body });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || error.message);
  }
  if (data.newsletter?.skipped) throw new Error(data.newsletter.skipped + '.');
  return data.newsletter;
}

async function withNewsletterButtons(work) {
  const buttons = [$('#nl-preview'), $('#nl-redo')];
  buttons.forEach((b) => { b.disabled = true; });
  flash($('#nl-msg'), 'Un momento…');
  try { await work(); } catch (err) { flash($('#nl-msg'), err.message, 'err'); }
  buttons.forEach((b) => { b.disabled = false; });
}

$('#nl-preview').addEventListener('click', () => withNewsletterButtons(async () => {
  const f = $('#settings-form').elements;
  const r = await newsletterAction({
    action: 'newsletter_preview',
    intro: f.newsletter_intro.value.trim() || null,
    subject: f.newsletter_intro_subject.value.trim() || null
  });
  $('#nl-frame').srcdoc = r.html;
  $('#nl-frame').hidden = false;
  flash($('#nl-msg'), `Asunto: «${r.subject}». Fichas: ${r.entities}. Actividades: ${r.activities ?? 0}.${r.intro ? '' : ' Sin carta: ya salió en otro boletín o está vacía.'}` +
    (r.contacts_pending ? ` Al rehacer el borrador entrarán en la lista de Brevo ${r.contacts_pending} correos de fichas que pidieron las novedades, menos los que se hayan dado de baja.` : ''));
}));

function contactsFailure({ failed, reason }) {
  const n = failed === 1 ? 'No ha entrado en la lista 1 correo' : `No han entrado en la lista ${failed} correos`;
  if (reason === 'permission') {
    return ` ${n}: la clave de Brevo no tiene permiso sobre los contactos. En Brevo → Ajustes → SMTP y API → Claves API, editen la clave, pongan los contactos en lectura y escritura, y rehagan el borrador.`;
  }
  return ` ${n}: Brevo ha dado un error${reason ? ` (código ${reason})` : ''}. Se reintenta en el siguiente borrador.`;
}

$('#nl-redo').addEventListener('click', () => {
  if (!confirm('¿Rehacer el borrador de Brevo con esta carta? Se pierde lo que hayan cambiado a mano en Brevo. No se envía a nadie.')) return;
  withNewsletterButtons(async () => {
    if (!await saveSettings()) throw new Error('No se han podido guardar los ajustes.');
    const r = await newsletterAction({ action: 'newsletter_redo' });
    if (r.dry_run) throw new Error('El envío está en modo de prueba o falta la clave de Brevo: no se ha cambiado nada.');
    flash($('#nl-msg'), `${r.redone ? 'Borrador rehecho' : 'Borrador creado'} con ${r.entities.length} fichas. Revísenlo y envíenlo desde Brevo → Campañas.` +
      (r.contacts?.added ? ` Han entrado en la lista ${r.contacts.added} correos de fichas que lo pidieron.` : '') +
      (r.contacts?.failed ? contactsFailure(r.contacts) : '') +
      (r.lists ? '' : ' Falta poner en Ajustes la lista de correo a la que va.'), 'ok');
  });
});

// ---------- Tipos (editor) ----------
let editingType = null;

function renderTypes() {
  $('#type-form').hidden = true;
  $('#types-list').innerHTML = types.length ? types.map((t) => {
    const n = entities.filter((e) => e.type === t.slug).length;
    return `<button class="type-card" data-slug="${esc(t.slug)}" style="border-left-color:${esc(t.color)}">
      <span class="ic">${esc(t.icon || '•')}</span>
      <span><strong>${esc(t.label_plural || t.label)}</strong><br>
      <span class="sub">${t.fields.length} campos · ${n} en el mapa · ${t.visibility === 'staff' ? 'solo equipo' : 'público'}</span></span>
    </button>`;
  }).join('') : '<p class="empty">Aún no hay tipos. Crea el primero.</p>';
}

$('#types-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('.type-card');
  if (b) openType(types.find((t) => t.slug === b.dataset.slug));
});
$('#type-new').addEventListener('click', () => openType(null));
$('#type-cancel').addEventListener('click', () => { $('#type-form').hidden = true; });

// Sinónimos de las opciones de una lista, una opción por línea: «Mar: océano, costa».
function synonymsText(fl) {
  const syn = fl.synonyms || {};
  return [...new Set([...(fl.options || []), ...Object.keys(syn)])]
    .map((o) => `${o}: ${[].concat(syn[o] || []).join(', ')}`.trim()).join('\n');
}
function parseSynonyms(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    const list = line.slice(at + 1).split(',').map((x) => x.trim()).filter(Boolean);
    if (list.length) out[line.slice(0, at).trim()] = list;
  }
  return out;
}

const slugify = (s) => norm(s).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);

function openType(t) {
  editingType = t ? { ...structuredClone(t), fields: t.fields.map((x) => ({ ...x, _saved: true })) } : {
    slug: '', label: '', label_plural: '', icon: '', color: cfg.theme?.primary || '#0f5c6e', sort: (types.length + 1) * 10,
    visibility: 'public', public_precision: 'exact', public_submission: true, requires_publication_consent: true,
    description: '', fields: []
  };
  const f = $('#type-form');
  ['slug', 'label', 'label_plural', 'icon', 'color', 'sort', 'visibility', 'public_precision', 'description'].forEach((k) => {
    f.elements[k].value = editingType[k] ?? '';
  });
  f.elements.public_submission.checked = !!editingType.public_submission;
  f.elements.requires_publication_consent.checked = !!editingType.requires_publication_consent;
  f.elements.slug.readOnly = !!t;
  $('#type-title').textContent = t ? 'Editar «' + t.label + '»' : 'Nuevo tipo';
  flash($('#type-msg'), '');
  renderFields();
  f.hidden = false;
  f.scrollIntoView({ behavior: 'smooth' });
}

$('#type-form').elements.label.addEventListener('input', (ev) => {
  const f = $('#type-form');
  if (!f.elements.slug.readOnly) f.elements.slug.value = slugify(ev.target.value).replace(/_/g, '-');
});

function renderFields() {
  const opts = (sel) => Object.entries(FIELD_TYPES).map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
  $('#fields-body').innerHTML = editingType.fields.map((fl, i) => `<tr data-i="${i}">
    <td><input data-k="label" value="${esc(fl.label)}" required></td>
    <td><input data-k="key" value="${esc(fl.key)}" pattern="[a-z0-9_]+" required size="10"></td>
    <td><select data-k="type">${opts(fl.type || 'text')}</select></td>
    <td><input data-k="options" value="${esc((fl.options || []).join(', '))}" placeholder="a, b, c" ${['select', 'multiselect'].includes(fl.type) ? '' : 'disabled'}></td>
    <td><input data-k="section" value="${esc(fl.section || '')}" size="10"></td>
    <td><input type="checkbox" data-k="required" ${fl.required ? 'checked' : ''}></td>
    <td><input type="checkbox" data-k="public" ${fl.public !== false ? 'checked' : ''}></td>
    <td><input type="checkbox" data-k="can_be_private" ${fl.can_be_private ? 'checked' : ''}></td>
    <td><input type="checkbox" data-k="submit" ${fl.submit !== false ? 'checked' : ''}></td>
    <td class="mv"><button type="button" data-mv="-1" title="Subir">↑</button><button type="button" data-mv="1" title="Bajar">↓</button><button type="button" data-del class="danger" title="Quitar">✕</button></td>
  </tr>${fl.type === 'multiselect' ? `<tr data-i="${i}" class="syn-row"><td colspan="10"><details>
    <summary>Sinónimos de «${esc(fl.label)}»</summary>
    <label>Una opción por línea, con sus sinónimos separados por comas. Quien busque un sinónimo en el formulario encontrará nuestra opción.
    <textarea data-k="synonyms" rows="10" spellcheck="true">${esc(synonymsText(fl))}</textarea></label>
  </details></td></tr>` : ''}`).join('') || '<tr><td colspan="10" class="hint">Sin campos todavía: el nombre, la ubicación y la imagen ya vienen incluidos.</td></tr>';
}

$('#fields-body').addEventListener('input', (ev) => {
  const tr = ev.target.closest('tr[data-i]');
  if (!tr) return;
  const fl = editingType.fields[+tr.dataset.i];
  const k = ev.target.dataset.k;
  if (ev.target.type === 'checkbox') fl[k] = ev.target.checked;
  else if (k === 'options') {
    fl.options = ev.target.value.split(',').map((x) => x.trim()).filter(Boolean);
    const box = $(`#fields-body .syn-row[data-i="${tr.dataset.i}"] textarea`);
    if (box) box.value = synonymsText(fl);
  } else if (k === 'synonyms') fl.synonyms = parseSynonyms(ev.target.value);
  else fl[k] = ev.target.value;
  if (k === 'label' && !fl._keyTouched && !fl._saved) {
    fl.key = slugify(ev.target.value);
    tr.querySelector('[data-k="key"]').value = fl.key;
  }
  if (k === 'key') fl._keyTouched = true;
  if (k === 'type') renderFields();
});
$('#fields-body').addEventListener('click', (ev) => {
  const tr = ev.target.closest('tr[data-i]');
  if (!tr) return;
  const i = +tr.dataset.i;
  const list = editingType.fields;
  if (ev.target.dataset.del !== undefined) {
    if (list[i]._saved && !confirm('Si quitas este campo, sus datos dejan de verse (no se borran). ¿Seguir?')) return;
    list.splice(i, 1);
  } else if (ev.target.dataset.mv) {
    const j = i + Number(ev.target.dataset.mv);
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
  } else return;
  renderFields();
});
$('#field-add').addEventListener('click', () => {
  const last = editingType.fields[editingType.fields.length - 1];
  editingType.fields.push({ key: '', label: '', type: 'text', section: last?.section || '', public: true });
  renderFields();
  $('#fields-body tr:last-child [data-k="label"]').focus();
});

$('#type-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const msg = $('#type-msg');
  const keys = editingType.fields.map((x) => x.key);
  if (keys.some((k) => !/^[a-z0-9_]+$/.test(k))) { flash(msg, 'Cada campo necesita una clave con minúsculas, números o _.', 'err'); return; }
  if (new Set(keys).size !== keys.length) { flash(msg, 'Hay dos campos con la misma clave.', 'err'); return; }
  for (const fl of editingType.fields) {
    const lost = fl.type === 'multiselect' && Object.keys(fl.synonyms || {}).find((o) => !(fl.options || []).includes(o));
    if (lost) { flash(msg, `En los sinónimos de «${fl.label}» está «${lost}», que no es una de sus opciones. Corrige o borra esa línea.`, 'err'); return; }
  }
  const row = {
    slug: f.elements.slug.value.trim(),
    label: f.elements.label.value.trim(),
    label_plural: f.elements.label_plural.value.trim() || null,
    icon: f.elements.icon.value.trim() || null,
    color: f.elements.color.value,
    sort: Number(f.elements.sort.value) || 0,
    visibility: f.elements.visibility.value,
    public_precision: f.elements.public_precision.value,
    public_submission: f.elements.public_submission.checked,
    requires_publication_consent: f.elements.requires_publication_consent.checked,
    description: f.elements.description.value.trim() || null,
    fields: editingType.fields.map(({ _keyTouched, _saved, ...fl }) => {
      const out = { key: fl.key, label: fl.label, type: fl.type || 'text' };
      if (['select', 'multiselect'].includes(out.type)) out.options = fl.options || [];
      if (out.type === 'multiselect' && Object.keys(fl.synonyms || {}).length) out.synonyms = fl.synonyms;
      if (fl.section) out.section = fl.section;
      if (fl.required) out.required = true;
      if (fl.public === false) out.public = false;
      if (fl.can_be_private) out.can_be_private = true;
      if (fl.submit === false) out.submit = false;
      ['help', 'help_link', 'help_link_label', 'placeholder', 'show_label', 'section_intro'].forEach((k) => { if (fl[k]) out[k] = fl[k]; });
      return out;
    })
  };
  flash(msg, 'Guardando…');
  const { error } = await sb.from('item_types').upsert(row, { onConflict: 'slug' });
  if (error) { flash(msg, error.message, 'err'); return; }
  await loadTypes();
  renderTypes();
});

boot();

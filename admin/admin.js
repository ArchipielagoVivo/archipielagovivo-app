/*
 * MAPA VIVO · PANEL DE ADMINISTRACIÓN
 * Página estática: entra con enlace mágico, lista altas pendientes,
 * permite editar, subir imagen, verificar, ocultar o rechazar.
 * La seguridad la ponen las políticas RLS de Supabase, no esta página.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { initBlog } from './blog.js';

const cfg = window.MAPA_CONFIG;
const BUCKET = cfg.imagesBucket || 'entity-images';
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

// ---------- Campos editables ----------
const FIELDS = [
  ['name', 'Nombre', 'text', 'wide'],
  ['registration_type', 'Tipo de registro', 'text'],
  ['category', 'Categoría', 'text'],
  ['format', 'Formato', 'text'],
  ['tags', 'Etiquetas', 'text'],
  ['location_id', 'Ubicación', 'location'],
  ['founded', 'Fundación', 'text'],
  ['description', 'Descripción', 'textarea', 'wide'],
  ['mission', 'Misión', 'textarea', 'wide'],
  ['activity', 'Actividad', 'textarea'],
  ['audience', 'Público', 'textarea'],
  ['needs', 'Necesita', 'textarea'],
  ['offers', 'Ofrece', 'textarea'],
  ['territory', 'Territorio de acción', 'text'],
  ['url', 'Web', 'text'],
  ['email', 'Correo público', 'email'],
  ['phone', 'Teléfono', 'text'],
  ['video', 'Vídeo', 'text'],
  ['instagram', 'Instagram', 'text'],
  ['facebook', 'Facebook', 'text'],
  ['bsky', 'Bluesky', 'text'],
  ['mastodon', 'Mastodon', 'text'],
  ['linkedin', 'LinkedIn', 'text'],
  ['youtube', 'YouTube', 'text'],
  ['tiktok', 'TikTok', 'text'],
  ['telegram', 'Telegram', 'text'],
  ['whatsapp', 'WhatsApp', 'text'],
  ['x', 'X', 'text'],
  ['threads', 'Threads', 'text'],
  ['pixelfed', 'Pixelfed', 'text'],
  ['github', 'GitHub', 'text'],
  ['verification_notes', 'Notas internas de verificación', 'textarea', 'wide']
];
const PRIVATE_OPTIONS = ['name', 'location', 'description', 'img', 'url', 'email', 'phone', 'video',
  'instagram', 'facebook', 'whatsapp', 'telegram'];

// ---------- Estado ----------
let session = null;
let me = null; // fila de staff
let entities = [];
let locations = [];
let current = null; // entidad abierta en el editor

const imageUrl = (img) => {
  if (!img) return null;
  if (/^https?:\/\//i.test(img)) return img;
  return sb.storage.from(BUCKET).getPublicUrl(img).data.publicUrl;
};

const show = (id) => {
  ['#view-login', '#view-noaccess', '#view-list', '#view-blog', '#view-locations', '#view-team', '#view-outreach', '#view-settings'].forEach((v) => { $(v).hidden = v !== id; });
};

const flash = (el, text, kind = '') => { el.textContent = text; el.className = 'msg ' + kind; };

const blog = initBlog({ sb, cfg, esc, norm, flash, getSession: () => session });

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
    const { count } = await sb.from('staff').select('user_id', { count: 'exact', head: true });
    $('#claim-box').hidden = count !== 0;
    show('#view-noaccess');
    return;
  }

  $('#ad-nav').hidden = false;
  $$('#ad-nav [data-admin]').forEach((b) => { b.hidden = me.role !== 'admin'; });
  await loadLocations();
  loadOutreachCount();
  await openView('pending');
  openFromHash();
}

// Enlace directo desde el aviso por correo: …/admin/#/entity/<entity_id>
function openFromHash() {
  const m = location.hash.match(/^#\/entity\/([A-Za-z0-9-]+)/);
  if (!m) return;
  const e = entities.find((x) => x.entity_id === m[1].toUpperCase());
  if (e) openEditor(e);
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
  const b = ev.target.closest('button[data-view]');
  if (b) openView(b.dataset.view);
});

async function openView(view) {
  $$('#ad-nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'pending' || view === 'all') {
    $('#list-filter').value = view === 'pending' ? 'pending' : 'all';
    show('#view-list');
    await loadEntities();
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
  } else if (view === 'settings') {
    show('#view-settings');
    await loadSettings();
  }
}

// ---------- Entidades ----------
async function loadEntities() {
  $('#list').innerHTML = '<p class="empty">Cargando…</p>';
  const { data, error } = await sb.from('entities').select('*').order('created_at', { ascending: false });
  if (error) { $('#list').innerHTML = `<p class="empty">Error: ${esc(error.message)}</p>`; return; }
  entities = data;
  updateCounts();
  renderList();
}

function updateCounts() {
  const n = entities.filter((e) => e.status === 'active' && e.verification_status === 'pending').length;
  $('#ad-n-pending').textContent = n || '';
}

function matchesFilter(e, f) {
  if (f === 'all') return true;
  if (f === 'hidden') return e.status !== 'active';
  if (f === 'rejected') return e.verification_status === 'rejected';
  return e.status === 'active' && e.verification_status === f;
}

function statusBadge(e) {
  if (e.verification_status === 'rejected') return '<span class="badge b-rejected">Rechazada</span>';
  if (e.status !== 'active') return `<span class="badge b-hidden">${e.status === 'hidden' ? 'Oculta' : 'Archivada'}</span>`;
  if (e.verification_status === 'verified') return '<span class="badge b-verified">Verificada</span>';
  return '<span class="badge b-pending">Por verificar</span>';
}

function locLabel(id) {
  return locations.find((l) => l.id === id)?.label || '';
}

function renderList() {
  const f = $('#list-filter').value;
  const q = norm($('#list-search').value);
  const rows = entities.filter((e) => matchesFilter(e, f)).filter((e) =>
    !q || norm([e.name, e.entity_id, e.municipality, e.island, e.category, e.contributor_email, e.email].join(' ')).includes(q));

  if (!rows.length) {
    $('#list').innerHTML = `<p class="empty">${f === 'pending' ? 'No hay nada pendiente de verificar. 🎉' : 'Sin resultados.'}</p>`;
    return;
  }
  $('#list').innerHTML = rows.map((e) => {
    const img = imageUrl(e.img);
    const place = [e.municipality, e.island].filter(Boolean).join(', ') || locLabel(e.location_id);
    const when = new Date(e.created_at).toLocaleDateString(cfg.locale || 'es');
    return `<button class="item" data-id="${esc(e.entity_id)}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="noimg">${esc((e.name || '?')[0].toUpperCase())}</span>`}
      <span><h3>${esc(e.name)}</h3>
      <span class="sub">${esc([e.category, place].filter(Boolean).join(' · '))}</span><br>
      <span class="sub">Alta: ${esc(when)} · ${esc(e.entity_id)}</span><br>
      ${statusBadge(e)}</span>
    </button>`;
  }).join('');
}

$('#list').addEventListener('click', (ev) => {
  const b = ev.target.closest('.item');
  if (b) openEditor(entities.find((e) => e.entity_id === b.dataset.id));
});
$('#list-filter').addEventListener('change', renderList);
$('#list-search').addEventListener('input', renderList);
$('#new-entity').addEventListener('click', () => openEditor(null));

// ---------- Editor ----------
function fieldHtml([key, label, type, cls]) {
  const v = current?.[key] ?? '';
  const wrap = (inner) => `<label class="${cls || ''}">${esc(label)}${inner}</label>`;
  if (type === 'textarea') return wrap(`<textarea name="${key}">${esc(v)}</textarea>`);
  if (type === 'location') {
    const opts = locations.map((l) => `<option value="${l.id}" ${l.id === v ? 'selected' : ''}>${esc(l.label)}${l.area && l.area !== l.label ? ' (' + esc(l.area) + ')' : ''}</option>`).join('');
    return wrap(`<select name="${key}"><option value="">—</option>${opts}</select>`);
  }
  return wrap(`<input type="${type}" name="${key}" value="${esc(v)}">`);
}

function openEditor(entity) {
  current = entity ? { ...entity } : { private_fields: [], status: 'active', verification_status: 'pending', source: 'manual' };
  $('#ed-title').textContent = entity ? entity.name : 'Nueva entidad';
  const priv = new Set(current.private_fields || []);
  $('#ed-fields').innerHTML = FIELDS.map(fieldHtml).join('') +
    `<fieldset><legend>No publicar estos datos</legend>${PRIVATE_OPTIONS.map((k) =>
      `<label><input type="checkbox" name="private" value="${k}" ${priv.has(k) ? 'checked' : ''}> ${esc(labelFor(k))}</label>`).join('')}</fieldset>`;
  const img = imageUrl(current.img);
  if (img) { $('#ed-img').src = img; $('#ed-img').alt = 'Imagen de ' + (current.name || ''); }
  else { $('#ed-img').removeAttribute('src'); $('#ed-img').alt = ''; }
  $('#ed-facts').innerHTML = entity ? [
    ['ID', entity.entity_id],
    ['Estado', entity.verification_status + ' / ' + entity.status],
    ['Ubicación escrita', entity.location_text],
    ['Quién la dio de alta', [entity.contributor_creator, entity.contributor_email].filter(Boolean).join(' · ')],
    ['Origen', entity.source],
    ['Alta', new Date(entity.created_at).toLocaleString(cfg.locale || 'es')],
    ['Verificada', entity.verified_at ? new Date(entity.verified_at).toLocaleString(cfg.locale || 'es') : '']
  ].filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') : '';
  $('#ed-file').value = '';
  flash($('#ed-msg'), '');
  $('#ed-verify').hidden = current.verification_status === 'verified' && current.status === 'active';
  $('#ed-reject').hidden = !entity || current.verification_status === 'rejected';
  $('#ed-hide').textContent = current.status === 'active' ? 'Ocultar' : 'Volver a mostrar';
  $('#ed-hide').hidden = !entity;
  $('#editor').showModal();
}

function labelFor(k) {
  return (FIELDS.find((f) => f[0] === k)?.[1]) || ({ location: 'Ubicación exacta', img: 'Imagen' }[k]) || k;
}

function readForm() {
  const fd = new FormData($('#edit-form'));
  const patch = {};
  FIELDS.forEach(([key, , type]) => {
    let v = fd.get(key);
    v = typeof v === 'string' ? v.trim() : v;
    if (type === 'location') {
      patch.location_id = v ? Number(v) : null;
      const loc = locations.find((l) => l.id === patch.location_id);
      patch.island = loc?.area || null;
      patch.municipality = loc?.locality || null;
    } else {
      patch[key] = v === '' ? null : v;
    }
  });
  patch.private_fields = fd.getAll('private');
  return patch;
}

async function save(extra = {}) {
  const msg = $('#ed-msg');
  const patch = { ...readForm(), ...extra };
  if (!patch.name) { flash(msg, 'El nombre es obligatorio.', 'err'); return false; }
  flash(msg, 'Guardando…');

  let id = current.entity_id;
  if (id) {
    const { error } = await sb.from('entities').update(patch).eq('entity_id', id);
    if (error) { flash(msg, error.message, 'err'); return false; }
  } else {
    const { data, error } = await sb.from('entities').insert({ ...patch, source: 'manual' }).select('entity_id').single();
    if (error) { flash(msg, error.message, 'err'); return false; }
    id = data.entity_id;
    // Alta manual: queda constancia de quién la autoriza.
    await sb.from('consents').insert({
      entity_id: id, purpose: 'publication', status: 'granted', source: 'manual',
      recorded_by: session.user.email, notes: 'Alta manual desde el panel'
    });
  }

  const file = $('#ed-file').files[0];
  if (file) {
    const ext = (file.name.split('.').pop() || 'webp').toLowerCase().replace('jpeg', 'jpg');
    const path = `${id}/logo.${ext}`;
    const up = await sb.storage.from(BUCKET).upload(path, file, { upsert: true, contentType: file.type });
    if (up.error) { flash(msg, 'Datos guardados, pero la imagen falló: ' + up.error.message, 'err'); return false; }
    await sb.from('entities').update({ img: path }).eq('entity_id', id);
  }

  current.entity_id = id;
  return true;
}

// Al verificar, la imagen subida desde el formulario (pending/…) se mueve
// a <entity_id>/logo.<ext> para que tenga una URL estable.
async function adoptPendingImage(id) {
  const { data } = await sb.from('entities').select('img').eq('entity_id', id).single();
  // Acepta la ruta (pending/…) o la URL pública completa de este bucket.
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  let img = data?.img || '';
  if (img.startsWith(cfg.supabaseUrl) && img.includes(marker)) img = decodeURIComponent(img.split(marker)[1]);
  if (!img.startsWith('pending/')) return;
  const ext = img.split('.').pop();
  const target = `${id}/logo.${ext}`;
  await sb.storage.from(BUCKET).remove([target]);
  const { error } = await sb.storage.from(BUCKET).move(img, target);
  if (!error) await sb.from('entities').update({ img: target }).eq('entity_id', id);
}

async function closeAndRefresh() {
  $('#editor').close();
  await loadEntities();
}

$('#ed-close').onclick = () => $('#editor').close();
$('#editor').addEventListener('close', () => { if (location.hash.startsWith('#/entity/')) history.replaceState(null, '', location.pathname); });
$('#ed-save').onclick = async () => { if (await save()) closeAndRefresh(); };
$('#ed-verify').onclick = async () => {
  if (!(await save({ verification_status: 'verified', status: 'active' }))) return;
  await adoptPendingImage(current.entity_id);
  closeAndRefresh();
};
$('#ed-hide').onclick = async () => {
  if (await save({ status: current.status === 'active' ? 'hidden' : 'active' })) closeAndRefresh();
};
$('#ed-reject').onclick = async () => {
  if (!confirm('¿Rechazar esta alta? No aparecerá en el mapa. Puedes cambiarlo después.')) return;
  if (await save({ verification_status: 'rejected' })) closeAndRefresh();
};

// ---------- Ubicaciones ----------
async function loadLocations() {
  const { data } = await sb.from('locations').select('*').order('level').order('label');
  locations = data || [];
}

function renderLocations() {
  const lv = { locality: 'Localidad', area: 'Zona', region: 'Región' };
  $('#loc-body').innerHTML = locations.map((l) => `<tr>
    <td>${esc(l.label)}${l.is_default ? ' <span class="badge b-verified">por defecto</span>' : ''}</td>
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
  const roles = { admin: 'Administración', verifier: 'Verificador/a' };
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

const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

async function loadOutreachCount() {
  const { count, error } = await sb.from('announcements').select('id', { count: 'exact', head: true })
    .eq('status', 'draft').in('channel', ['social', 'whatsapp']);
  if (error) { $('#ad-nav [data-view="outreach"]').hidden = true; return; }
  $('#ad-n-outreach').textContent = count || '';
}

async function loadOutreach() {
  const box = $('#out-list');
  box.innerHTML = '<p class="empty">Cargando…</p>';
  const status = $('#out-filter').value;
  const channel = $('#out-channel').value;
  let q = sb.from('announcements').select('*').eq('status', status).order('scheduled_for', { ascending: true, nullsFirst: false });
  q = channel ? q.eq('channel', channel) : q.in('channel', ['social', 'whatsapp']);
  const { data, error } = await q;
  if (error) {
    box.innerHTML = `<p class="empty">La difusión aún no está activada en esta base de datos (${esc(error.message)}).</p>`;
    return;
  }
  announcements = data;
  loadOutreachCount();
  if (!data.length) { box.innerHTML = '<p class="empty">Nada por aquí.</p>'; return; }
  const names = new Map(entities.map((e) => [e.entity_id, e.name]));
  box.innerHTML = data.map((a) => {
    const editable = a.status === 'draft' || a.status === 'approved';
    const results = a.results && Object.keys(a.results).length ? `<pre>${esc(JSON.stringify(a.results, null, 2))}</pre>` : '';
    return `<article class="ann" data-id="${a.id}">
      <header>
        <strong>${esc(names.get(a.entity_id) || a.entity_id)}</strong>
        <span class="badge">${esc(CHANNEL[a.channel] || a.channel)}</span>
        <span class="badge b-${esc(a.status)}">${esc(ANN_STATUS[a.status] || a.status)}</span>
        <button data-act="open" class="ghost" title="Abrir ficha">↗</button>
      </header>
      <textarea data-f="body" rows="6" ${editable ? '' : 'readonly'}>${esc(a.body)}</textarea>
      <div class="row">
        ${a.channel === 'social' ? `<label>Publicar el <input type="datetime-local" data-f="scheduled_for" value="${esc(toLocalInput(a.scheduled_for))}" ${editable ? '' : 'readonly'}></label>` : ''}
        <button data-act="copy">Copiar texto</button>
        ${a.channel !== 'newsletter' ? '<button data-act="mentions">Copiar menciones de Instagram</button>' : ''}
        ${editable ? '<button data-act="save">Guardar</button>' : ''}
        ${a.status === 'draft' ? '<button data-act="approve" class="primary">Aprobar</button>' : ''}
        ${editable ? '<button data-act="skip" class="danger">Descartar</button>' : ''}
        ${a.status === 'failed' || a.status === 'skipped' ? '<button data-act="retry">Volver a revisar</button>' : ''}
      </div>
      ${a.error ? `<p class="msg err">${esc(a.error)}</p>` : ''}
      ${a.published_at ? `<p class="hint">Publicada el ${esc(new Date(a.published_at).toLocaleString(cfg.locale || 'es'))}</p>` : ''}
      ${results}
      <div class="mentions" hidden></div>
    </article>`;
  }).join('');
}

const copy = async (text, btn) => {
  try { await navigator.clipboard.writeText(text); } catch { prompt('Copia el texto:', text); return; }
  const old = btn.textContent; btn.textContent = '¡Copiado!'; setTimeout(() => { btn.textContent = old; }, 1500);
};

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
    case 'open': { const e = entities.find((x) => x.entity_id === a.entity_id); if (e) openEditor(e); break; }
    case 'copy': copy(body, btn); break;
    case 'save': update({}); break;
    case 'approve': update({ status: 'approved' }); break;
    case 'skip': update({ status: 'skipped' }); break;
    case 'retry': update({ status: 'draft', error: null }); break;
    case 'mentions': {
      const box = card.querySelector('.mentions');
      const { data, error } = await sb.rpc('social_mentions', { network: 'instagram', exclude_entity: a.entity_id });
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
    ? new Date(data.newsletter_last_sent_at).toLocaleString(cfg.locale || 'es') : 'nunca';
}

$('#settings-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const patch = {};
  Array.from(ev.target.elements).forEach((el) => {
    if (!el.name || !settings || !Object.prototype.hasOwnProperty.call(settings, el.name)) return;
    if (el.type === 'checkbox') patch[el.name] = el.checked;
    else if (el.type === 'number') patch[el.name] = el.value === '' ? null : Number(el.value);
    else if (el.name === 'newsletter_list_ids') patch[el.name] = el.value.split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite);
    else patch[el.name] = el.value.trim() === '' ? null : el.value.trim();
  });
  const { error } = await sb.from('settings').update(patch).eq('id', true);
  if (error) flash($('#set-msg'), error.message, 'err');
  else { flash($('#set-msg'), 'Guardado.', 'ok'); loadSettings(); }
});

boot();

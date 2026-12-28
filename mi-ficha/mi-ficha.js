/*
 * ARCHIPIÉLAGO VIVO · MI FICHA
 * Quien inscribió una ficha entra con un enlace a su correo y la cambia.
 * Qué fichas ve y qué puede tocar lo decide la base de datos (my_items y
 * submit_item_change, migración 0015), no esta página.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { renderChanges } from './changes.js';

const cfg = window.MAPA_CONFIG;
// Se lee antes de crear el cliente, que limpia la dirección.
const linkFailed = /[#&?]error(_code)?=/.test(location.hash + location.search);
const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
const view = document.getElementById('mf-view');
const formRoot = document.getElementById('inscripcion-form');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const imageUrl = (img) => /^https?:\/\//i.test(img) ? img
  : sb.storage.from(cfg.imagesBucket || 'item-images').getPublicUrl(img).data.publicUrl;

if (cfg.siteUrl) document.getElementById('mf-home').href = cfg.siteUrl;
if (cfg.theme?.logo) Object.assign(document.getElementById('mf-logo'), { src: cfg.theme.logo, hidden: false });
if (cfg.theme?.primary) document.documentElement.style.setProperty('--color-primary-dark', cfg.theme.primary);

let session = null;
let items = [];
let types = [];

const contact = cfg.contactEmail ? ` a <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>` : '';
const hideForm = () => { formRoot.hidden = true; formRoot.replaceChildren(); };

// ---------- Entrar ----------
function showLogin(message = '') {
  hideForm();
  view.innerHTML = `<form class="mf-card mf-login">
    <h2>Entra con tu correo</h2>
    <p>Usa el correo que pusiste como persona de contacto al inscribir la ficha. No se publica y puede ser distinto del que se ve en el mapa.</p>
    <p>Te enviamos un enlace para entrar, sin contraseña.</p>
    <label for="mf-email">Tu correo de contacto (el privado)</label>
    <input id="mf-email" type="email" name="email" required autocomplete="email">
    <button class="button button-primary">Enviarme el enlace</button>
    <p class="mf-msg err" role="status">${esc(message)}</p>
  </form>`;
  view.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const button = ev.target.querySelector('button');
    const msg = ev.target.querySelector('.mf-msg');
    button.disabled = true;
    msg.className = 'mf-msg';
    msg.textContent = 'Enviando…';
    // Se envía a cualquier correo, tenga ficha o no: así esta pantalla no
    // dice quién está en la base de datos.
    const { error } = await sb.auth.signInWithOtp({
      email: ev.target.email.value.trim(),
      options: { emailRedirectTo: location.origin + location.pathname }
    });
    button.disabled = false;
    if (error) {
      msg.className = 'mf-msg err';
      msg.textContent = error.status === 429
        ? 'Se han pedido muchos enlaces seguidos. Espera unos minutos y vuelve a probar.'
        : 'No se ha podido enviar el enlace. Inténtalo de nuevo.';
    } else {
      msg.textContent = 'Listo. Mira tu correo y abre el enlace. Si no llega en unos minutos, revisa la carpeta de correo no deseado.';
    }
  });
}

const sessionBar = () => `<p class="mf-session"><span>Has entrado como ${esc(session.user.email)}</span>
  <button type="button" class="av-link-button" data-act="logout">Salir</button></p>`;

// ---------- Mis fichas ----------
function stateText(it) {
  if (it.pending) return 'Cambios pendientes de verificar';
  if (it.verification_status === 'rejected') return 'No se muestra en el mapa';
  if (it.status !== 'active' || !published(it)) return 'No se ve en el mapa';
  return it.verification_status === 'verified' ? 'Verificada' : 'Pendiente de verificación';
}

const typeOf = (it) => types.find((t) => t.slug === it.type) || { fields: [] };
const published = (it) => typeOf(it).requires_publication_consent === false || it.consents.publication === true;

async function load(openId = null, message = '') {
  hideForm();
  view.innerHTML = '<p>Cargando…</p>';
  const [mine, ty] = await Promise.all([sb.rpc('my_items'), sb.from('item_types').select('*')]);
  if (mine.error || ty.error) {
    view.innerHTML = `${sessionBar()}<div class="mf-card"><p>No se han podido cargar tus fichas. Vuelve a probar en un momento.</p>
      <button type="button" class="button button-secondary" data-act="reload">Volver a probar</button></div>`;
    return;
  }
  items = mine.data;
  types = ty.data;
  const target = items.find((i) => i.id === openId) || (items.length === 1 ? items[0] : null);
  if (target) return openItem(target, message);
  showList();
}

function showList() {
  hideForm();
  view.innerHTML = sessionBar() + (items.length
    ? `<h2>Tus fichas</h2><ul class="mf-list">${items.map((it) =>
        `<li><button type="button" data-act="open" data-id="${esc(it.id)}"><strong>${esc(it.name)}</strong>
         <span class="mf-state">${esc(stateText(it))}</span></button></li>`).join('')}</ul>`
    : `<div class="mf-card"><h2>Este correo no es el de contacto de ninguna ficha</h2>
       <p>Para entrar hace falta el correo que se puso como persona de contacto al inscribirla. No es el que se ve en el mapa, aunque a veces coincidan.</p>
       <p>Prueba con otro correo. Si no recuerdas cuál era, escríbenos${contact} con el nombre de la ficha.</p>
       <p><button type="button" class="button button-primary" data-act="logout">Probar con otro correo</button></p>
       <a href="../inscripcion/">Inscribir una ficha nueva</a></div>`);
}

// La ficha con los cambios propuestos encima, para seguir editándolos.
function withPending(it) {
  const out = { ...it, data: { ...it.data }, private_fields: [...it.private_fields] };
  for (const [key, c] of Object.entries(it.pending?.changes || {})) {
    if (key === 'name' || key === 'location' || key === 'img') out[key] = c.to;
    else if (key.startsWith('data.')) out.data[key.slice(5)] = c.to;
    else if (key.startsWith('public.')) out.private_fields = out.private_fields.filter((k) => k !== key.slice(7));
  }
  return out;
}

async function openItem(it, message = '') {
  const cards = [];
  if (message) cards.push(`<div class="mf-card" id="mf-saved" tabindex="-1"><p><strong>${esc(message)}</strong></p></div>`);

  if (it.pending) {
    cards.push(`<div class="mf-card mf-notice"><h2>Cambios pendientes de verificar</h2>
      <p>${it.verification_status === 'rejected' ? 'El equipo los revisará.' : 'En el mapa se sigue viendo la versión anterior hasta que el equipo los revise.'} Puedes seguir cambiando cosas.</p>
      ${renderChanges(it.pending.changes, { fields: typeOf(it).fields, imageUrl, item: it })}
      <button type="button" class="av-link-button" data-act="cancel" data-id="${esc(it.id)}">Descartar estos cambios</button></div>`);
  } else if (it.last_review?.status === 'rejected' && !message) {
    cards.push(`<div class="mf-card mf-notice"><h2>Los últimos cambios no se han publicado</h2>
      <p>${it.last_review.note ? 'Nota del equipo: ' + esc(it.last_review.note) : 'El equipo no los ha aprobado. Si tienes dudas, escríbenos' + contact + '.'}</p></div>`);
  }
  if (it.verification_status === 'rejected' && !it.pending) {
    cards.push('<div class="mf-card"><p>El equipo no ha verificado esta ficha y no sale en el mapa. Si la corriges, la volverá a revisar.</p></div>');
  }

  const visible = it.status === 'active' && it.verification_status !== 'rejected' && published(it);
  const map = cfg.mapUrl || '../map/';
  view.innerHTML = `${sessionBar()}
    <p class="mf-actions"><span class="mf-state">${esc(stateText(it))}</span>
      ${visible ? `<a href="${esc(map + (map.includes('?') ? '&' : '?') + 'item=' + encodeURIComponent(it.id))}">Ver en el mapa</a>` : ''}
      ${items.length > 1 ? '<button type="button" class="av-link-button" data-act="list">Ver todas tus fichas</button>' : ''}</p>
    ${cards.join('')}`;

  try {
    await window.AVForm.edit({ item: withPending(it), onSave: (payload) => save(it, payload) });
  } catch (err) {
    hideForm();
    view.insertAdjacentHTML('beforeend', `<div class="mf-card"><p>${esc(err.message)}</p></div>`);
  }
  if (message) document.getElementById('mf-saved')?.focus();
}

async function save(it, payload) {
  // Si no se toca la imagen propuesta, sigue propuesta.
  if (!('img' in payload) && it.pending?.changes.img) payload.img = it.pending.changes.img.to;
  const { data, error } = await sb.rpc('submit_item_change', { p_item: it.id, payload });
  if (error) throw new Error(error.message || 'No se han podido guardar los cambios.');

  let text = 'No había nada que cambiar.';
  if (data.pending && data.applied) text = 'Guardado. Lo que has ocultado, borrado o cambiado en los permisos ya está aplicado; el resto se publicará cuando el equipo lo revise.';
  else if (data.pending) text = 'Guardado. El equipo revisará los cambios antes de publicarlos.';
  else if (data.applied) text = 'Guardado. Los cambios ya están aplicados.';
  await load(it.id, text);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

view.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'logout') sb.auth.signOut();
  if (b.dataset.act === 'reload') load();
  if (b.dataset.act === 'list') showList();
  if (b.dataset.act === 'open') openItem(items.find((i) => i.id === b.dataset.id));
  if (b.dataset.act === 'cancel') {
    b.disabled = true;
    const { error } = await sb.rpc('cancel_item_change', { p_item: b.dataset.id });
    await load(b.dataset.id, error ? 'No se han podido descartar los cambios. Vuelve a probar.' : 'Has descartado los cambios.');
  }
});

// ---------- Sesión ----------
const { data } = await sb.auth.getSession();
session = data.session;
sb.auth.onAuthStateChange((_ev, s) => {
  const changed = (s?.user?.id || null) !== (session?.user?.id || null);
  session = s;
  // Fuera de la llamada: supabase-js no admite otras peticiones dentro.
  if (changed) setTimeout(() => (session ? load() : showLogin()), 0);
});
if (session) load();
else showLogin(linkFailed ? 'Ese enlace ha caducado o ya se usó. Pide otro.' : '');

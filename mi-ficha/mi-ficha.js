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
// Fichas de oficio (las añadió el equipo). Con su enlace propio, que llega por
// correo: #ficha=<token>. Desde el mapa, sin él: ?oficio=<id>.
const teamToken = (location.hash.match(/^#ficha=([0-9a-f-]{36})$/i) || [])[1] || null;
const teamId = (new URLSearchParams(location.search).get('oficio') || '').toUpperCase();
const askLink = !teamToken && /^[A-Z0-9-]{4,32}$/.test(teamId);
const view = document.getElementById('mf-view');
const formRoot = document.getElementById('inscripcion-form');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const imageUrl = (img) => /^https?:\/\//i.test(img) ? img
  : sb.storage.from(cfg.imagesBucket || 'item-images').getPublicUrl(img).data.publicUrl;

if (cfg.siteUrl) document.getElementById('mf-home').href = cfg.siteUrl;
if (cfg.theme?.logo) Object.assign(document.getElementById('mf-logo'), { src: cfg.theme.logo, hidden: false });
if (cfg.theme?.primary) document.documentElement.style.setProperty('--color-primary-dark', cfg.theme.primary);

if (teamToken || askLink) {
  document.getElementById('mf-title').textContent = 'Su ficha en el mapa';
  document.getElementById('mf-lead').hidden = true;
}

let session = null;
let items = [];
let types = [];
let completing = false; // rellenando una ficha de oficio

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
  if (unclaimed(it)) return 'En el mapa, añadida de oficio';
  if (it.pending) return 'Cambios pendientes de verificar';
  if (it.verification_status === 'rejected') return 'No se muestra en el mapa';
  if (it.status !== 'active' || !published(it)) return 'No se ve en el mapa';
  return it.verification_status === 'verified' ? 'Verificada' : 'Pendiente de verificación';
}

const typeOf = (it) => types.find((t) => t.slug === it.type) || { fields: [] };
const unclaimed = (it) => it.team_state === 'unclaimed' && it.status === 'active';
const published = (it) => typeOf(it).requires_publication_consent === false || it.consents.publication === true;

async function load(openId = null, message = '') {
  if (teamToken) return loadTeamItem(message);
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

// ---------- Ficha añadida por el equipo, con su enlace ----------
async function loadTeamItem(message = '') {
  hideForm();
  view.innerHTML = '<p>Cargando…</p>';
  const [one, ty] = await Promise.all([sb.rpc('team_item', { p_token: teamToken }), sb.from('item_types').select('*')]);
  if (one.error || ty.error) {
    view.innerHTML = `<div class="mf-card"><p>No se ha podido cargar la ficha. Vuelvan a probar en un momento.</p>
      <button type="button" class="button button-secondary" data-act="reload">Volver a probar</button></div>`;
    return;
  }
  if (!one.data) {
    view.innerHTML = `<div class="mf-card"><h2>Este enlace ya no sirve</h2>
      <p>Puede que la ficha se haya borrado o que ya esté verificada. Si está verificada, <a href="./">entren con su correo de contacto</a> para cambiarla.</p>
      <p>Si necesitan ayuda, escríbannos${contact}.</p></div>`;
    return;
  }
  items = [one.data];
  types = ty.data;
  return openItem(one.data, message);
}

// Lo que se lee al llegar sin haberse inscrito.
const whyHere = (name) => `<h2>¿Han llegado aquí sin haberse registrado?</h2>
  <p>Hemos añadido ${name ? `<strong>${esc(name)}</strong>` : 'su ficha'} al mapa de oficio, con información que ya era pública. Consideramos que su entidad o proyecto es tan importante y representativo que este mapa no podría funcionar sin ustedes.</p>
  <p>Pueden aceptar la ficha, completarla o eliminarla.</p>`;

// Se guarda como texto del permiso.
const ACCEPT_TEXT = 'Confirmamos que la información es correcta y que pueden publicarla en el mapa.';
function showTeamChoice(it, message = '') {
  hideForm();
  const type = typeOf(it);
  const rows = [['Lugar', String(it.location || '').split(' > ').reverse().join(', ')],
    ...type.fields.map((f) => [f.label, [].concat(it.data[f.key] ?? []).join(', ').replace(f.type === 'select' ? /^\d+ - / : /^$/, '')])]
    .filter(([, v]) => v);
  const source = /^https?:/i.test(it.source_reference || '')
    ? `<p>La información salió de <a href="${esc(it.source_reference)}" rel="noopener">${esc(it.source_reference)}</a>.</p>` : '';
  view.innerHTML = `${message ? `<div class="mf-card" id="mf-saved" tabindex="-1"><p><strong>${esc(message)}</strong></p></div>` : ''}
    <div class="mf-card">${unclaimed(it) ? whyHere(it.name) : `<h2>${esc(it.name)}</h2><p>Ahora mismo la ficha no sale en el mapa.</p>`}
      ${cfg.privacyUrl ? `<p><a href="${esc(cfg.privacyUrl)}">Cómo cuidamos los datos</a></p>` : ''}</div>
    <div class="mf-card"><h2>Su ficha</h2>
      ${it.img ? `<img class="mf-logo" src="${esc(imageUrl(it.img))}" alt="Imagen de ${esc(it.name)}">` : ''}
      <dl class="mf-data"><div><dt>Nombre</dt><dd>${esc(it.name)}</dd></div>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${source}</div>
    <div class="mf-card"><h2>Aceptarla</h2>
      <p>La ficha pasa a ser suya, tal como está. ${esc(ACCEPT_TEXT)}</p>
      <button type="button" class="button button-primary" data-act="accept">Aceptar la ficha</button>
      <p class="mf-msg err" role="status"></p></div>
    <div class="mf-card"><h2>Completarla</h2>
      <p>Corrijan lo que haga falta y añadan lo que quieran, como lo que necesitan u ofrecen. Al guardar con el permiso de publicación, la ficha pasa a ser suya.</p>
      <button type="button" class="button button-secondary" data-act="complete">Completar la ficha</button></div>
    <details class="mf-card mf-delete"><summary>Eliminarla</summary>
      <p>Se borran la ficha y su imagen, y no volveremos a añadirla. No se puede deshacer.</p>
      <button type="button" class="button mf-danger" data-act="delete">Sí, eliminar la ficha</button>
      <p class="mf-msg err" role="status"></p></details>`;
  if (message) document.getElementById('mf-saved').focus();
}

const teamNotice = (it) => (it.team_state === 'claimed' ? '' : `<div class="mf-card mf-notice">
  <p><strong>Para que la ficha sea suya</strong>, enciendan en el último paso el permiso de publicación y guarden. Si guardan sin encenderlo, no saldrá en el mapa.</p>
  <button type="button" class="av-link-button" data-act="choice">Volver a las opciones</button></div>`);

// Desde el mapa, sin el enlace: se envía solo al correo que consta en la ficha.
function showAskLink() {
  hideForm();
  view.innerHTML = `<div class="mf-card">${whyHere('')}
    <p>Para comprobar que son ustedes, enviamos un enlace al correo de contacto que consta en la ficha.</p>
    <button type="button" class="button button-primary" data-act="ask">Enviar el enlace a ese correo</button>
    <p class="mf-msg" role="status"></p>
    <p>¿No reconocen el correo o no llega? Escríbannos${contact} con el nombre de la ficha.</p>
    ${cfg.privacyUrl ? `<p><a href="${esc(cfg.privacyUrl)}">Cómo cuidamos los datos</a></p>` : ''}</div>`;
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
  if (teamToken && it.team_state !== 'claimed' && !completing) return showTeamChoice(it, message);
  const cards = [teamToken ? teamNotice(it) : ''];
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

  const visible = it.status === 'active' && it.verification_status !== 'rejected' && (published(it) || unclaimed(it));
  const map = cfg.mapUrl || '../map/';
  view.innerHTML = `${teamToken ? '' : sessionBar()}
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
  const willHide = unclaimed(it) && payload.consents?.publication !== true;
  if (willHide && !confirm('No han encendido el permiso de publicación: la ficha dejará de salir en el mapa. ¿Guardar así?')) {
    throw new Error('No se ha guardado nada. El permiso de publicación está en este mismo paso.');
  }
  const { data, error } = teamToken
    ? await sb.rpc('save_team_item', { p_token: teamToken, payload })
    : await sb.rpc('submit_item_change', { p_item: it.id, payload });
  if (error) throw new Error(error.message || 'No se han podido guardar los cambios.');

  let text = 'No había nada que cambiar.';
  if (data.pending && data.applied) text = 'Guardado. Lo que has ocultado, borrado o cambiado en los permisos ya está aplicado; el resto se publicará cuando el equipo lo revise.';
  else if (data.pending) text = 'Guardado. El equipo revisará los cambios antes de publicarlos.';
  else if (data.applied) text = 'Guardado. Los cambios ya están aplicados.';
  if (willHide) text = 'Guardado. La ficha ya no sale en el mapa.';
  else if (it.team_state && it.team_state !== 'claimed' && payload.consents?.publication === true) {
    text = 'Gracias. La ficha ya es suya: sale en el mapa como pendiente hasta que el equipo la verifique.';
  }
  completing = false;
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
  if (b.dataset.act === 'choice') { completing = false; openItem(items[0]); }
  if (b.dataset.act === 'complete') { completing = true; await openItem(items[0]); window.scrollTo({ top: 0 }); }
  if (b.dataset.act === 'accept') {
    const it = items[0];
    b.disabled = true;
    try {
      await save(it, {
        updated_at: it.updated_at, name: it.name, location: it.location, data: it.data, private_fields: it.private_fields,
        consents: { accuracy: true, publication: true }, consent_texts: { accuracy: ACCEPT_TEXT, publication: ACCEPT_TEXT }
      });
    } catch (err) {
      b.disabled = false;
      b.parentElement.querySelector('.mf-msg').textContent = err.message;
    }
  }
  if (b.dataset.act === 'ask') {
    const msg = b.parentElement.querySelector('.mf-msg');
    b.disabled = true;
    msg.textContent = 'Enviando…';
    const { error } = await sb.functions.invoke('team-items', { body: { action: 'request_link', id: teamId } });
    if (error) b.disabled = false;
    // No dice si hay correo ni cuál es: eso solo lo sabe la entidad.
    msg.textContent = error ? 'No se ha podido enviar. Vuelvan a probar en unos minutos.'
      : 'Listo. Si la ficha tiene correo de contacto, el enlace llegará en unos minutos. Se puede pedir una vez al día.';
  }
  if (b.dataset.act === 'delete') {
    const msg = b.parentElement.querySelector('.mf-msg');
    b.disabled = true;
    msg.textContent = 'Eliminando…';
    const { data, error } = await sb.functions.invoke('team-items', { body: { action: 'delete', token: teamToken } });
    if (error || !data?.deleted) {
      b.disabled = false;
      msg.textContent = 'No se ha podido eliminar. Vuelvan a probar o escríbannos' + (cfg.contactEmail ? ' a ' + cfg.contactEmail : '') + '.';
      return;
    }
    hideForm();
    history.replaceState(null, '', location.pathname);
    view.innerHTML = '<div class="mf-card" tabindex="-1"><h2>Ficha eliminada</h2><p>Ya no sale en el mapa y no volveremos a añadirla.</p></div>';
    view.firstElementChild.focus();
  }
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
  if (changed && !teamToken && !askLink) setTimeout(() => (session ? load() : showLogin()), 0);
});
if (askLink) showAskLink();
else if (session || teamToken) load();
else showLogin(linkFailed ? 'Ese enlace ha caducado o ya se usó. Pide otro.' : '');

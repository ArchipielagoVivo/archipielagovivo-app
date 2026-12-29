/*
 * ARCHIPIÉLAGO VIVO · MI FICHA
 * Quien inscribió una ficha entra con un enlace a su correo y la cambia.
 * Qué fichas ve y qué puede tocar lo decide la base de datos (my_items y
 * submit_item_change, migración 0015), no esta página.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { renderChanges } from './changes.js';
import { initActivities, BLOCKED } from './actividades.js';
import { readPoint } from '../agenda/punto.js';

const cfg = window.MAPA_CONFIG;
// Se lee antes de crear el cliente, que limpia la dirección.
const linkFailed = /[#&?]error(_code)?=/.test(location.hash + location.search);
const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
// Fichas de oficio (las añadió el equipo). Con su enlace propio, que llega por
// correo o por una red: #ficha=<token>. El que llega por una red caduca y no
// dice qué correo tiene la ficha: se pide (it.share). Desde el mapa, sin él: ?oficio=<id>, y con
// &para=eliminar si lo que quieren es quitarla.
const teamToken = (location.hash.match(/^#ficha=([0-9a-f-]{36})$/i) || [])[1] || null;
const teamId = (new URLSearchParams(location.search).get('oficio') || '').toUpperCase();
const wantsDelete = new URLSearchParams(location.search).get('para') === 'eliminar';
// Quien reclama una ficha o pide quitarla con otro correo: #reclamo=<token>.
const claimToken = (location.hash.match(/^#reclamo=([0-9a-f-]{36})$/i) || [])[1] || null;
// Desde la agenda o la portada, para anunciar una actividad: ?para=actividad.
let wantsActivity = new URLSearchParams(location.search).get('para') === 'actividad';
// Y dónde será, si se marcó en el mapa: &punto=latitud,longitud.
let wantsPoint = readPoint(new URLSearchParams(location.search).get('punto'));
// Para que el mapa ofrezca «Añadir actividad» solo a quien puede (map/map.js).
const rememberActivities = (can) => {
  try { if (can) localStorage.setItem('av-actividades', '1'); else localStorage.removeItem('av-actividades'); } catch { /* sin almacenamiento, el mapa no lo ofrece */ }
};
const askLink = !teamToken && !claimToken && /^[A-Z0-9-]{4,32}$/.test(teamId);
const view = document.getElementById('mf-view');
const formRoot = document.getElementById('inscripcion-form');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const imageUrl = (img) => /^https?:\/\//i.test(img) ? img
  : sb.storage.from(cfg.imagesBucket || 'item-images').getPublicUrl(img).data.publicUrl;

if (cfg.theme?.primary) document.documentElement.style.setProperty('--color-primary-dark', cfg.theme.primary);

if (teamToken || askLink || claimToken) {
  document.getElementById('mf-title').textContent = 'Su ficha en el mapa';
  document.getElementById('mf-lead').hidden = true;
}

let session = null;
let items = [];
let types = [];
const activities = initActivities({ sb, cfg, esc, view, bar: activityBar });
let completing = false; // rellenando una ficha de oficio
let askSurvey = false; // acaban de guardar cambios: sale la encuesta

const contact = cfg.contactEmail ? ` a <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>` : '';
const hideForm = () => { formRoot.hidden = true; formRoot.replaceChildren(); };

// ---------- Entrar ----------
function showLogin(message = '') {
  hideForm();
  view.innerHTML = `<form class="mf-card mf-login">
    <h2>${wantsActivity ? 'Entra para anunciar una actividad' : 'Entra con tu correo'}</h2>
    <p>Usa el correo que pusiste como persona de contacto al inscribir la ficha. No se publica y puede ser distinto del que se ve en el mapa.</p>
    <label for="mf-email">Tu correo de contacto (el privado)</label>
    <input id="mf-email" type="email" name="email" required autocomplete="email">
    <button class="button button-primary">Enviarme el enlace</button>
    <p class="mf-hint">El enlace te deja entrar sin contraseña.</p>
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
  if (it.returned) return 'Pendiente de corregir';
  if (it.team_state === 'unclaimed') return it.on_map === false || it.status !== 'active' ? 'Añadida de oficio, sin publicar' : 'En el mapa, añadida de oficio';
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
  const [mine, ty] = await Promise.all([sb.rpc('my_items'), sb.from('item_types').select('*'), activities.load()]);
  if (mine.error || ty.error) {
    view.innerHTML = `${sessionBar()}<div class="mf-card"><p>No se han podido cargar tus fichas. Vuelve a probar en un momento.</p>
      <button type="button" class="button button-secondary" data-act="reload">Volver a probar</button></div>`;
    return;
  }
  items = mine.data;
  types = ty.data;
  const target = items.find((i) => i.id === openId);
  if (target) return openItem(target, message);
  const organizers = items.filter((i) => activities.reason(i.id) === null);
  rememberActivities(organizers.length > 0);
  if (wantsActivity && organizers.length === 1) return showHome(organizers[0]);
  if (items.length === 1) return showHome(items[0]);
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
      <p>Puede que haya caducado, que la ficha se haya borrado o que ya tenga respuesta. Si ya la aceptaron, <a href="./">entren con su correo de contacto</a> para cambiarla.</p>
      <p>Si necesitan otro enlace o ayuda, escríbannos${contact}.</p></div>`;
    return;
  }
  items = [one.data];
  types = ty.data;
  return openItem(one.data, message);
}

// Lo que se lee al llegar sin haberse inscrito.
const whyHere = (name, onMap = true) => `<h2>¿Han llegado aquí sin haberse registrado?</h2>
  <p>${onMap ? `Hemos añadido <strong>${esc(name)}</strong> al mapa de oficio, con información que ya era pública.`
    : `Hemos preparado de oficio la ficha de <strong>${esc(name)}</strong> para el mapa, con información que ya era pública. Ahora mismo no está publicada.`} Consideramos que su entidad o proyecto es tan importante y representativo que este mapa no podría funcionar sin ustedes.</p>
  <p>Pueden aceptar la ficha, completarla o eliminarla.</p>`;

// Se guarda como texto del permiso.
const ACCEPT_TEXT = 'Confirmamos que la información es correcta y que pueden publicarla en el mapa.';

// Lo que pide el equipo.
const askedNotes = (it) => (it.returned ? `<div class="mf-card mf-notice"><h2>Qué les pedimos que corrijan</h2>
  <blockquote class="mf-note">${esc(it.returned.note || '')}</blockquote>
  <p>Pueden cambiarlo en «Completar la ficha». Cuando guarden, la revisaremos.</p></div>` : '');
const longDate = (d) => new Date(new Date(d) - 6e4).toLocaleDateString(cfg.locale || 'es', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Atlantic/Canary' });
const mailField = (id) => `<label for="${id}">Su correo de contacto</label>
  <input id="${id}" type="email" name="email" required maxlength="200" autocomplete="email">
  <p class="mf-hint">No se publica. Con él podrán entrar después a cambiar la ficha.</p>`;
function showTeamChoice(it, message = '') {
  hideForm();
  const type = typeOf(it);
  const hidden = new Set(it.private_fields);
  const place = String(it.location || '').split(' > ');
  const rows = [['Lugar', (hidden.has('location') ? place.slice(0, 1) : place).reverse().join(', '), hidden.has('island')],
    ...type.fields.map((f) => [f.label, [].concat(it.data[f.key] ?? []).join(', ').replace(f.type === 'select' ? /^\d+ - / : /^$/, ''),
      hidden.has(f.key) || f.public === false])]
    .filter(([, v]) => v);
  const list = (some) => some.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  const kept = rows.filter(([, , p]) => p);
  const source = /^https?:/i.test(it.source_reference || '')
    ? `<p>La información salió de <a href="${esc(it.source_reference)}" rel="noopener">${esc(it.source_reference)}</a>.</p>` : '';
  view.innerHTML = `${message ? `<div class="mf-card" id="mf-saved" tabindex="-1"><p><strong>${esc(message)}</strong></p></div>` : ''}
    <div class="mf-card">${it.team_state === 'unclaimed' ? whyHere(it.name, it.on_map !== false) : `<h2>${esc(it.name)}</h2><p>Ahora mismo la ficha no sale en el mapa.</p>`}
      ${cfg.privacyUrl ? `<p><a href="${esc(cfg.privacyUrl)}">Cómo cuidamos los datos</a></p>` : ''}
      ${it.share ? `<p>Este enlace es solo para ustedes y vale hasta el ${esc(longDate(it.share))}.</p>` : ''}</div>
    ${askedNotes(it)}
    <div class="mf-card"><h2>${it.on_map === false ? 'Lo que se publicaría' : 'Lo que se ve en el mapa'}</h2>
      ${it.img && !hidden.has('img') ? `<img class="mf-logo" src="${esc(imageUrl(it.img))}" alt="Imagen de ${esc(it.name)}">` : ''}
      <dl class="mf-data"><div><dt>Nombre</dt><dd>${esc(it.name)}</dd></div>${list(rows.filter(([, , p]) => !p))}</dl>
      ${kept.length ? `<details class="mf-kept"><summary>También tenemos guardado, sin publicar</summary><dl class="mf-data">${list(kept)}</dl>
        <p>Sin su permiso no lo enseñamos. Si quieren que se vea, márquenlo en «Completar la ficha».</p></details>` : ''}
      ${source}</div>
    <div class="mf-card"><h2>Aceptarla</h2>
      <p>La ficha pasa a ser suya y se publica lo mismo que ven arriba. ${esc(ACCEPT_TEXT)}</p>
      ${it.share ? `<form class="mf-login" data-share="accept">${mailField('mf-accept-email')}
        <button class="button button-primary">Aceptar la ficha</button><p class="mf-msg err" role="status"></p></form>`
        : '<button type="button" class="button button-primary" data-act="accept">Aceptar la ficha</button><p class="mf-msg err" role="status"></p>'}</div>
    <div class="mf-card"><h2>Completarla</h2>
      <p>Corrijan lo que haga falta y añadan lo que quieran, como lo que necesitan u ofrecen. Al guardar con el permiso de publicación, la ficha pasa a ser suya.</p>
      <button type="button" class="button button-secondary" data-act="complete">Completar la ficha</button></div>
    ${it.share ? `<details class="mf-card mf-delete"><summary>Pedir que la eliminen</summary>
      <p>${it.on_map === false ? 'No la publicaremos' : 'La ocultamos en cuanto lo pidan'}. Después el equipo lo revisa, la borra y les responde. Una vez borrada, no volveremos a añadirla.</p>
      <form class="mf-login" data-share="remove"><label for="mf-remove-email">Su correo</label>
        <input id="mf-remove-email" type="email" name="email" required maxlength="200" autocomplete="email">
        <p class="mf-hint">Solo para responderles.</p>
        <button class="button mf-danger">Pedir que la eliminen</button><p class="mf-msg err" role="status"></p></form></details>`
    : `<details class="mf-card mf-delete"><summary>Eliminarla</summary>
      <p>Se borran la ficha y su imagen, y no volveremos a añadirla. No se puede deshacer.</p>
      <button type="button" class="button mf-danger" data-act="delete">Sí, eliminar la ficha</button>
      <p class="mf-msg err" role="status"></p></details>`}`;
  if (message) document.getElementById('mf-saved').focus();
}

const teamNotice = (it) => (it.team_state === 'claimed' ? '' : `<div class="mf-card mf-notice">
  <p><strong>Para que la ficha sea suya</strong>, enciendan en el último paso el permiso de publicación y guarden. Si guardan sin encenderlo, no saldrá en el mapa.</p>
  <button type="button" class="av-link-button" data-act="choice">Volver a las opciones</button></div>`);

// ---------- Desde el mapa, sin el enlace ----------
const claimMsg = '<p class="mf-msg" role="status"></p>';
async function showAskLink() {
  hideForm();
  view.innerHTML = '<p>Cargando…</p>';
  const { data: info, error } = await sb.rpc('team_item_contact', { p_item: teamId });
  if (error) {
    view.innerHTML = `<div class="mf-card"><p>No se ha podido cargar la ficha. Vuelvan a probar en un momento.</p>
      <button type="button" class="button button-secondary" data-act="ask-again">Volver a probar</button></div>`;
    return;
  }
  if (!info) {
    view.innerHTML = `<div class="mf-card"><h2>Esta ficha ya no espera respuesta</h2>
      <p>Puede que la entidad ya la haya aceptado o que se haya quitado del mapa. Si es suya, <a href="./">entren con su correo de contacto</a>.</p>
      <p>Si necesitan ayuda, escríbannos${contact}.</p></div>`;
    return;
  }
  const intro = wantsDelete ? `<h2>Quitar del mapa la ficha de ${esc(info.name)}</h2>
    <p>La añadimos de oficio, con información que ya era pública. Si no quieren estar, la quitamos y no volveremos a añadirla.</p>` : whyHere(info.name);
  const after = !wantsDelete
    ? 'Si es un correo de la web de la entidad, entrarán directamente. Si no, les diremos cómo demostrar que es suya.'
    : 'En cuanto lo confirmen dejará de verse en el mapa. Después el equipo lo revisa y la borra.';
  const form = `<form class="mf-login" data-claim>
      <label for="mf-claim-email">Su correo</label>
      <input id="mf-claim-email" type="email" name="email" required maxlength="200" autocomplete="email">
      <input type="text" name="website_confirm" tabindex="-1" autocomplete="off" aria-hidden="true" class="mf-trap">
      <button class="button ${info.contact ? 'button-secondary' : 'button-primary'}">Enviar un enlace para confirmarlo</button>${claimMsg}
    </form>`;
  view.innerHTML = `<div class="mf-card">${intro}${info.contact ? `
    <p>Para comprobar que son ustedes, enviamos un enlace al correo de contacto que consta en la ficha.${wantsDelete ? ' El botón para eliminarla está al final de la página que se abre.' : ''}</p>
    <button type="button" class="button button-primary" data-act="ask">Enviar el enlace a ese correo</button>${claimMsg}</div>
    <details class="mf-card"><summary>No llega o no tenemos acceso a ese correo</summary>
      <p>Déjennos otro. Cuando lo confirmen, el equipo lo revisará${wantsDelete ? ' y les responderá' : ' y les diremos cómo demostrar que la entidad es suya'}.</p>${form}</details>`
    : `<p>No tenemos un correo de la entidad con el que comprobarlo, así que necesitamos el suyo. ${after}</p>${form}</div>`}
    <div class="mf-card"><p>El correo no se publica: solo lo usamos para esto. ${cfg.privacyUrl ? `<a href="${esc(cfg.privacyUrl)}#oficio">Cómo cuidamos los datos</a>.` : ''}</p>
      <p>¿Necesitan ayuda? Escríbannos${contact} con el nombre de la ficha.</p></div>`;
}

const callClaim = async (body) => {
  const { data, error } = await sb.functions.invoke('team-items', { body });
  if (!error) return data;
  const detail = await error.context?.json?.().catch(() => null);
  throw Object.assign(new Error(detail?.error || 'No se ha podido completar. Vuelvan a probar en unos minutos.'), { status: error.context?.status });
};

// Con el enlace del correo que acaban de dejar: #reclamo=<token>.
async function loadClaim(action = 'claim_state', extra = {}) {
  const c = await callClaim({ action, token: claimToken, ...extra });
  if (c.ficha) {
    // El correo es de la web de la entidad: pasan a su ficha.
    history.replaceState(null, '', `${location.pathname}#ficha=${c.ficha}`);
    location.reload();
    return;
  }
  const name = `<strong>${esc(c.name)}</strong>`;
  const mail = `<strong>${esc(c.email)}</strong>`;
  let html;
  if (c.status === 'sent') {
    html = c.kind === 'delete'
      ? `<h2>¿Quitar del mapa la ficha de ${esc(c.name)}?</h2><p>Su correo es ${mail}. Les escribiremos ahí cuando el equipo lo haya revisado.</p>
        <button type="button" class="button mf-danger" data-act="claim-confirm">Sí, quitar la ficha</button>${claimMsg}`
      : `<h2>Confirmen que ${esc(c.name)} es su entidad</h2><p>Su correo es ${mail}.</p>
        <button type="button" class="button button-primary" data-act="claim-confirm">Sí, es nuestra entidad</button>${claimMsg}`;
  } else if (c.status === 'done') {
    html = `<h2>Hecho</h2><p>Hemos comprobado que ${name} es su entidad. El enlace para gestionar la ficha está en ${mail}. Si no lo encuentran, escríbannos${contact}.</p>`;
  } else if (c.status === 'denied') {
    html = `<h2>Petición revisada</h2><p>Les hemos respondido a ${mail}. Si creen que es un error, escríbannos${contact}.</p>`;
  } else if (c.kind === 'delete') {
    html = `<h2>${c.hid ? 'La ficha ya no se ve en el mapa' : 'Hemos recibido su petición'}</h2>
      <p>${c.hid ? `El equipo revisará la petición antes de borrar del todo la ficha de ${name}.` : `El equipo la revisará antes de quitar la ficha de ${name}.`} Les escribiremos a ${mail}.</p>`;
  } else {
    html = `<h2>${c.place ? 'Lo comprobaremos' : 'Un último paso'}</h2>
      ${c.place ? `<p>Gracias. Buscaremos el código en «${esc(c.place)}» y les escribiremos a ${mail}. No lo quiten hasta entonces.</p>`
        : `<p>Para comprobar que ${name} es suya, pongan este código un momento en su web o en la descripción de una de sus redes:</p>`}
      <p class="mf-code">${esc(c.code)}</p>
      <form class="mf-login" data-place><label for="mf-place">${c.place ? '¿Lo han puesto en otro sitio?' : '¿Dónde lo han puesto?'}</label>
        <input id="mf-place" name="place" required maxlength="300" placeholder="Enlace a su web o a su perfil">
        <button class="button ${c.place ? 'button-secondary' : 'button-primary'}">Ya está puesto</button>${claimMsg}</form>
      <p>También pueden escribirnos desde una de esas cuentas o desde un correo de la entidad${contact}, con el código.</p>
      <p>Pueden volver a esta página cuando lo tengan, con el mismo enlace del correo.</p>`;
  }
  view.innerHTML = `<div class="mf-card" tabindex="-1">${html}</div>`;
  if (action !== 'claim_state') view.firstElementChild.focus();
}
async function showClaim() {
  hideForm();
  view.innerHTML = '<p>Cargando…</p>';
  try { await loadClaim(); } catch (err) {
    view.innerHTML = err.status === 404
      ? `<div class="mf-card"><h2>Este enlace ya no sirve</h2><p>Los enlaces duran 7 días. También puede que la ficha ya se haya borrado o tenga respuesta. Pueden volver a pedirlo desde la ficha en el mapa o escribirnos${contact}.</p></div>`
      : `<div class="mf-card"><p>${esc(err.message)}</p><button type="button" class="button button-secondary" data-act="claim-again">Volver a probar</button></div>`;
  }
}

// Con un enlace llegado por una red: aceptar o pedir que se elimine.
view.addEventListener('submit', async (ev) => {
  const form = ev.target.closest('[data-share]');
  if (!form) return;
  ev.preventDefault();
  const button = form.querySelector('button');
  const email = form.email.value.trim();
  button.disabled = true;
  try {
    if (form.dataset.share === 'accept') { await save(items[0], { ...asIs(items[0]), contributor_email: email }); return; }
    const { hidden } = await callClaim({ action: 'share_remove', token: teamToken, email });
    showDone('Hemos recibido su petición', `${hidden ? 'La ficha no se ve en el mapa.' : 'La ficha sigue en el mapa hasta que se decida.'} El equipo lo revisará y les escribirá a <strong>${esc(email)}</strong>.`);
  } catch (err) {
    button.disabled = false;
    form.querySelector('.mf-msg').textContent = err.message;
  }
});

view.addEventListener('submit', async (ev) => {
  const form = ev.target.closest('[data-claim], [data-place]');
  if (!form) return;
  ev.preventDefault();
  const button = form.querySelector('button');
  const msg = form.querySelector('.mf-msg');
  const say = (text, bad) => { msg.className = 'mf-msg' + (bad ? ' err' : ''); msg.textContent = text; };
  button.disabled = true;
  say('Enviando…');
  try {
    if ('place' in form.dataset) { await loadClaim('claim_place', { place: form.place.value }); return; }
    await callClaim({ action: 'claim', id: teamId, kind: wantsDelete ? 'delete' : 'accept', email: form.email.value.trim(), website_confirm: form.website_confirm.value });
    say(`Listo. Abran el correo que les hemos enviado a ${form.email.value.trim()} y confirmen. Puede tardar unos minutos o estar en correo no deseado.`);
  } catch (err) {
    button.disabled = false;
    say(err.message, true);
  }
});

function showList() {
  hideForm();
  // Si vienen a anunciar una actividad, solo las que pueden.
  const organizers = wantsActivity ? items.filter((i) => activities.reason(i.id) === null) : [];
  view.innerHTML = sessionBar() + (items.length
    ? `<h2>${organizers.length ? '¿Quién organiza la actividad?' : 'Tus fichas'}</h2><ul class="mf-list">${(organizers.length ? organizers : items).map((it) =>
        `<li><button type="button" data-act="open" data-id="${esc(it.id)}"><strong>${esc(it.name)}</strong>
         <span class="mf-state">${esc(stateText(it))}</span></button></li>`).join('')}</ul>`
    : `<div class="mf-card"><h2>Este correo no es el de contacto de ninguna ficha</h2>
       <p>Para entrar hace falta el correo que se puso como persona de contacto al inscribirla. No es el que se ve en el mapa, aunque a veces coincidan.</p>
       <p>Prueba con otro correo. Si no recuerdas cuál era, escríbenos${contact} con el nombre de la ficha.</p>
       <p><button type="button" class="button button-primary" data-act="logout">Probar con otro correo</button></p>
       <a href="../inscripcion/">Inscribir una ficha nueva</a></div>`);
}

// ---------- Qué quieren hacer: la ficha o sus actividades ----------
const allItems = () => (items.length > 1 ? '<button type="button" class="av-link-button" data-act="list">Ver todas tus fichas</button>' : '');

// Encima de las actividades. En el formulario ya hay un botón para volver.
function activityBar(it, inForm = false) {
  return sessionBar() + (inForm ? '' : `<p class="mf-actions"><button type="button" class="av-link-button" data-act="home" data-id="${esc(it.id)}">← Volver a ${esc(it.name)}</button></p>`);
}

function showHome(it) {
  const reason = activities.reason(it.id);
  // Sin aceptar todavía, o si la agenda no responde: directamente la ficha.
  if (reason === undefined || unclaimed(it)) return openItem(it);
  if (wantsActivity) {
    wantsActivity = false;
    const at = wantsPoint;
    wantsPoint = null;
    if (!reason) { hideForm(); return activities.open(it, at); }
  }
  hideForm();
  const n = activities.upcoming(it.id);
  view.innerHTML = `${sessionBar()}
    <h2 id="mf-home" tabindex="-1">${esc(it.name)}</h2>
    <p class="mf-actions"><span class="mf-state">${esc(stateText(it))}</span>${allItems()}</p>
    <div class="mf-choices">
      <button type="button" data-act="edit" data-id="${esc(it.id)}"><strong>Modificar la ficha</strong>
        <span>Corregir los datos, la imagen, los permisos o lo que necesitas y ofreces.</span></button>
      ${reason ? `<div><strong>Anunciar actividades</strong><span>${esc(BLOCKED[reason] || BLOCKED.hidden)}</span></div>`
        : `<button type="button" data-act="activities" data-id="${esc(it.id)}"><strong>${n ? `Actividades (${n} por venir)` : 'Anunciar actividades'}</strong>
        <span>${n ? 'Añadir, cambiar, cancelar o aplazar lo que sale en la agenda.' : 'Talleres, encuentros, charlas… Salen en la agenda al momento.'}</span></button>`}
    </div>`;
  document.getElementById('mf-home').focus({ preventScroll: true });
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

  if (it.returned && !message && teamToken) cards.push(askedNotes(it));
  else if (it.returned && !message) {
    cards.push(`<div class="mf-card mf-notice"><h2>Te pedimos que corrijas tu ficha</h2>
      <p>No está rechazada: sigue en el mapa como pendiente de verificación. Antes de verificarla, el equipo te pide esto:</p>
      <blockquote class="mf-note">${esc(it.returned.note || '')}</blockquote>
      <p>Cuando guardes los cambios, la volveremos a revisar.</p></div>`);
  }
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
      ${!teamToken && activities.reason(it.id) !== undefined && !unclaimed(it) ? `<button type="button" class="av-link-button" data-act="home" data-id="${esc(it.id)}">Volver</button>` : ''}
      ${allItems()}</p>
    ${teamToken || it.verification_status !== 'verified' ? '' : '<p>El equipo revisa los cambios antes de publicarlos. Mientras tanto, se sigue viendo la versión anterior.</p>'}
    ${cards.join('')}`;
  showSurvey();

  try {
    await window.AVForm.edit({ item: withPending(it), onSave: (payload) => save(it, payload), askEmail: !!it.share });
  } catch (err) {
    hideForm();
    view.insertAdjacentHTML('beforeend', `<div class="mf-card"><p>${esc(err.message)}</p></div>`);
  }
  if (message) document.getElementById('mf-saved')?.focus();
}

// Tal como está, para aceptarla sin cambios.
const asIs = (it) => ({
  updated_at: it.updated_at, name: it.name, location: it.location, data: it.data, private_fields: it.private_fields,
  consents: { accuracy: true, publication: true }, consent_texts: { accuracy: ACCEPT_TEXT, publication: ACCEPT_TEXT }
});

function showDone(title, html) {
  hideForm();
  history.replaceState(null, '', location.pathname);
  view.innerHTML = `<div class="mf-card" tabindex="-1"><h2>${title}</h2><p>${html}</p></div>`;
  view.firstElementChild.focus();
}

// Debajo del aviso de que se ha guardado (inscripcion/encuesta.js).
function showSurvey() {
  const survey = askSurvey && window.AVEncuesta?.('edit');
  askSurvey = false;
  if (!survey) return;
  survey.classList.add('mf-card');
  document.getElementById('mf-saved')?.after(survey);
}

async function save(it, payload) {
  // Si no se toca la imagen propuesta, sigue propuesta.
  if (!('img' in payload) && it.pending?.changes.img) payload.img = it.pending.changes.img.to;
  const willHide = it.team_state === 'unclaimed' && payload.consents?.publication !== true;
  if (willHide && !confirm(`No han encendido el permiso de publicación: la ficha ${it.on_map === false ? 'no saldrá' : 'dejará de salir'} en el mapa. ¿Guardar así?`)) {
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
  if (it.share) {
    // El enlace llegado por una red ya no abre la ficha: ahora se entra con el correo.
    showDone(willHide ? 'Guardado' : 'Gracias. La ficha ya es suya', `${willHide ? 'La ficha no sale en el mapa.' : 'Sale en el mapa como pendiente hasta que el equipo la verifique.'}
      Para volver a cambiarla, <a href="./">entren en «Mi ficha»</a> con <strong>${esc(payload.contributor_email)}</strong>. Este enlace ya no sirve.`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  // Aceptar o completar una ficha de oficio es otro trámite: ahí no se pregunta.
  askSurvey = Boolean(data.pending || data.applied) && !(it.team_state && it.team_state !== 'claimed');
  await load(it.id, text);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

view.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.act === 'logout') { rememberActivities(false); sb.auth.signOut(); }
  if (b.dataset.act === 'reload') load();
  if (b.dataset.act === 'list') showList();
  const it = items.find((i) => i.id === b.dataset.id);
  if (b.dataset.act === 'open' || b.dataset.act === 'home') showHome(it);
  if (b.dataset.act === 'edit') { await openItem(it); window.scrollTo({ top: 0 }); }
  if (b.dataset.act === 'activities') activities.open(it);
  if (b.dataset.act === 'choice') { completing = false; openItem(items[0]); }
  if (b.dataset.act === 'complete') { completing = true; await openItem(items[0]); window.scrollTo({ top: 0 }); }
  if (b.dataset.act === 'accept') {
    const it = items[0];
    b.disabled = true;
    try {
      await save(it, asIs(it));
    } catch (err) {
      b.disabled = false;
      b.parentElement.querySelector('.mf-msg').textContent = err.message;
    }
  }
  if (b.dataset.act === 'ask-again') showAskLink();
  if (b.dataset.act === 'claim-again') showClaim();
  if (b.dataset.act === 'claim-confirm') {
    b.disabled = true;
    try { await loadClaim('claim_confirm'); } catch (err) {
      b.disabled = false;
      const msg = b.parentElement.querySelector('.mf-msg');
      msg.className = 'mf-msg err';
      msg.textContent = err.message;
    }
  }
  if (b.dataset.act === 'ask') {
    const msg = b.parentElement.querySelector('.mf-msg');
    b.disabled = true;
    msg.textContent = 'Enviando…';
    const { error } = await sb.functions.invoke('team-items', { body: { action: 'request_link', id: teamId } });
    if (error) b.disabled = false;
    // No dice cuál es el correo: eso solo lo sabe la entidad.
    msg.textContent = error ? 'No se ha podido enviar. Vuelvan a probar en unos minutos.'
      : 'Listo. El enlace llegará en unos minutos. Se puede pedir una vez al día y tres en total.';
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
  if (changed && !teamToken && !askLink && !claimToken) setTimeout(() => (session ? load() : showLogin()), 0);
});
if (claimToken) showClaim();
else if (askLink) showAskLink();
else if (session || teamToken) load();
else showLogin(linkFailed ? 'Ese enlace ha caducado o ya se usó. Pide otro.' : '');

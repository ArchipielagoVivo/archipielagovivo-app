/*
 * ARCHIPIÉLAGO VIVO · MI FICHA · ACTIVIDADES PARA LA AGENDA
 * La entidad anuncia, cambia, cancela o borra sus actividades; el equipo las
 * aprueba en el panel. Quién puede y qué se admite lo decide la base de datos
 * (my_activities y save_activity, migración de la agenda), no esta página.
 */
import { placeAt } from '../agenda/punto.js';

const A = window.AVAgenda;
const LIMIT = 1.9 * 1024 * 1024;      // el almacén admite 2 MB

// Por qué una ficha no puede anunciar (activity_block).
export const BLOCKED = {
  type: 'Las actividades las anuncian las entidades verificadas del mapa. Esta ficha es de una persona.',
  pending: 'Podrás anunciar actividades cuando el equipo verifique esta ficha.',
  hidden: 'Para anunciar actividades, la ficha tiene que verse en el mapa.'
};

export function initActivities({ sb, cfg, esc, view, bar }) {
  const files = () => sb.storage.from(cfg.imagesBucket || 'item-images');
  const imageUrl = (img) => files().getPublicUrl(img).data.publicUrl;
  let item = null;        // ficha abierta
  let mine = [];          // todas las actividades de quien ha entrado
  let blocked = null;     // ficha → motivo, o null si no se ha podido leer
  let locations = null;

  async function load() {
    const { data, error } = await sb.rpc('my_activities');
    blocked = error ? null : data.blocked;
    mine = error ? [] : data.activities;
    return !error;
  }

  // undefined: no se sabe (la agenda aún no está en la base de datos).
  const reason = (id) => (blocked ? blocked[id] ?? null : undefined);
  const upcoming = (id) => mine.filter((a) => a.item_id === id && !a.past).length;

  // ---------- Lista ----------
  const shown = (a) => (a.proposed ? { ...a, ...a.proposed } : a);
  function state(a) {
    if (a.cancelled) return 'Cancelada';
    if (a.status === 'rejected') return 'No publicada';
    if (a.status === 'pending') return 'Pendiente de aprobar';
    return a.proposed ? 'En la agenda, con cambios pendientes de aprobar' : 'En la agenda';
  }
  function row(a) {
    const v = shown(a);
    const button = (act, text, cls = '') => `<button type="button" class="av-link-button${cls}" data-actividad="${act}" data-id="${a.id}">${text}</button>`;
    return `<li class="mf-card mf-activity"><h3>${esc(v.title)}</h3>
      <p><strong>${esc(A.when(v))}</strong><br>${esc(A.where(v))}</p>
      <p class="mf-state">${esc(a.past ? 'Ya pasó' : state(a))}</p>
      ${a.proposed && !a.past ? '<p class="mf-state">En la agenda se sigue viendo la versión anterior.</p>' : ''}
      ${a.review_note && !a.past ? `<p>Nota del equipo: ${esc(a.review_note)}</p>` : ''}
      <p class="mf-actions">${a.past ? '' : button('editar', 'Cambiar')}
        ${button('repetir', 'Copiar en otra fecha')}
        ${a.status === 'published' && !a.past ? button(a.cancelled ? 'reanudar' : 'cancelar', a.cancelled ? 'Quitar la cancelación' : 'Marcar como cancelada') : ''}
        ${a.status === 'published' && !a.past ? `<a href="/agenda.html#actividad-${a.id}">Ver en la agenda</a>` : ''}
        ${button('borrar', 'Borrar')}</p></li>`;
  }
  function list(message = '') {
    const own = mine.filter((a) => a.item_id === item.id);
    const next = own.filter((a) => !a.past);
    const past = own.filter((a) => a.past).reverse();
    view.innerHTML = `${bar(item)}
      ${message ? `<div class="mf-card" id="mf-saved" tabindex="-1" role="status"><p><strong>${esc(message)}</strong></p></div>` : ''}
      <div class="mf-row"><h2>Actividades de ${esc(item.name)}</h2>
        <button type="button" class="button button-primary" data-actividad="nueva">Añadir una actividad</button></div>
      ${next.length ? `<ul class="mf-list">${next.map(row).join('')}</ul>`
        : '<div class="mf-card"><p>No hay actividades por venir. Las que añadas saldrán en la agenda cuando el equipo las apruebe.</p></div>'}
      ${past.length ? `<details class="mf-past"><summary>Ya pasadas (${past.length})</summary><ul class="mf-list">${past.map(row).join('')}</ul></details>` : ''}`;
    if (message) document.getElementById('mf-saved').focus();
  }

  // ---------- Formulario ----------
  const field = (id, label, control, help = '') => `<div class="av-field"><label for="ac-${id}">${label}</label>
    ${help ? `<p class="av-help" id="ac-${id}-help">${help}</p>` : ''}${control}</div>`;
  const input = (id, v, attrs = '') => `<input id="ac-${id}" name="${id}" value="${esc(v ?? '')}" ${attrs}>`;
  const radios = (name, title, options, value) => `<fieldset class="av-field"><legend>${title}</legend><div class="mf-radios">${options.map(([v, text]) =>
    `<label class="av-option"><input type="radio" name="${name}" value="${v}"${v === value ? ' checked' : ''}> ${text}</label>`).join('')}</div></fieldset>`;

  // a: la que se cambia o se copia; copy: es una nueva a partir de otra;
  // at: [lat, lon] marcado en el mapa de la web para una nueva.
  async function form(a = null, copy = false, at = null) {
    if (!locations) {
      const { data, error } = await sb.from('locations').select('label,area,locality,level');
      if (error) { list('No se ha podido abrir el formulario. Vuelve a probar en un momento.'); return; }
      locations = data;
    }
    const v = a ? shown(a) : { mode: 'in_person', cost: 'free' };
    if (at) Object.assign(v, { lat: at[0], lon: at[1], location: (await placeAt(at[0], at[1], locations))?.label });
    const words = window.AVPlace.words();
    const topics = [...new Set([...(cfg.agenda.topics || []), ...(v.topic ? [v.topic] : [])])];
    const url = 'type="url" inputmode="url" maxlength="500" placeholder="https://"';
    view.innerHTML = `${bar(item, true)}<form class="mf-card" id="ac-form" novalidate>
      <h2 tabindex="-1">${a && !copy ? 'Cambiar la actividad' : 'Nueva actividad'}</h2>
      ${field('title', 'Título', input('title', v.title, 'type="text" required maxlength="120"'))}
      ${field('description', 'Descripción', `<textarea id="ac-description" name="description" rows="5" maxlength="2000">${esc(v.description ?? '')}</textarea>`)}
      ${field('topic', 'Tema', `<select id="ac-topic" name="topic" required><option value="">Elige una opción…</option>${topics.map((t) => `<option${t === v.topic ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`)}
      <div class="mf-when">
        ${field('starts_on', 'Día', input('starts_on', copy ? '' : v.starts_on, `type="date" required min="${a && !copy && v.starts_on < A.today() ? v.starts_on : A.today()}"`))}
        ${field('starts_at', 'Empieza', input('starts_at', v.starts_at, 'type="time"'))}
        ${field('ends_at', 'Acaba', input('ends_at', v.ends_at, 'type="time"'))}
        ${field('ends_on', 'Último día', input('ends_on', copy ? '' : v.ends_on, 'type="date"'), 'Solo si dura más de uno')}
      </div>
      ${radios('mode', 'Modalidad', Object.entries(A.MODES), v.mode)}
      <div id="ac-place">
        <div class="mf-two"><div class="av-field"><label for="ac-area">${esc(words.area)}</label><select id="ac-area"></select></div>
          <div class="av-field" id="ac-town-box"><label for="ac-town">${esc(words.locality)}</label><select id="ac-town"></select></div></div>
        <input type="hidden" name="location" value="${esc(v.location ?? '')}">
        ${field('address', 'Dirección', input('address', v.address, 'type="text" maxlength="200" aria-describedby="ac-address-help"'), 'Todo el mundo la verá en la agenda. Si no quieres publicarla, pon un punto de encuentro o «se dirá al apuntarse».')}
        <div class="av-field av-point"><p class="av-point-title">Punto en el mapa (opcional)</p>
          <p class="av-help">También es público. Al marcarlo se ponen solas la isla y el municipio.</p>
          <div class="av-point-map" id="ac-point" role="group" aria-label="Mapa para marcar el punto"></div>
          <p class="av-help" id="ac-point-status" role="status"></p>
          <div class="av-point-actions"><button type="button" class="av-link-button" id="ac-point-mark">Marcar el centro del mapa</button>
            <button type="button" class="av-link-button" id="ac-point-clear" hidden>Quitar el punto</button></div>
          <input type="hidden" name="point" value="${typeof v.lat === 'number' ? v.lat + ',' + v.lon : ''}"></div>
      </div>
      <div id="ac-join">${radios('join', 'Enlace de videoconferencia', [['later', 'Se da al apuntarse'], ['public', 'Mostrarlo en la agenda']], v.join_url ? 'public' : 'later')}
        <div id="ac-join-url">${field('join_url', 'Enlace', input('join_url', v.join_url, url + ' aria-describedby="ac-join_url-help"'), 'Cualquiera que vea la agenda podrá entrar.')}</div></div>
      ${radios('cost', 'Coste', [['free', 'Gratis'], ['donation', 'Aportación voluntaria'], ['paid', 'Precio']], v.cost)}
      <div id="ac-price-box">${field('price', 'Precio', input('price', v.price, 'type="text" maxlength="80" placeholder="Por ejemplo: 5 €"'))}</div>
      ${field('url', 'Página web del evento (opcional)', input('url', v.url, url))}
      ${field('contact', 'Contacto (opcional)', input('contact', v.contact, 'type="text" maxlength="200" placeholder="Correo, teléfono o enlace a una red" aria-describedby="ac-contact-help"'), 'Todo el mundo lo verá en la agenda. No usamos el correo privado de la ficha.')}
      <div class="av-field"><label for="ac-file">Cartel o imagen (opcional)</label>
        <div id="ac-image"></div><input type="file" id="ac-file" accept="image/png,image/jpeg,image/webp"></div>
      <p class="av-form-error" role="alert" hidden></p>
      <div class="av-nav"><button type="button" class="button button-secondary" data-actividad="volver">Volver</button>
        <button type="submit" class="button button-primary">Enviar para aprobar</button></div></form>`;

    const f = view.querySelector('form');
    const $ = (s) => f.querySelector(s);
    window.AVPlace.connect({
      area: $('#ac-area'), town: $('#ac-town'), townBox: $('#ac-town-box'), input: f.elements.location,
      locations, valueOf: (l) => l.label, placeholder: 'Elige una opción…'
    });
    // Si se elige otro sitio a mano, el punto anterior deja de valer; si es el
    // punto el que cambia el sitio, no.
    let chosen = 0;
    for (const s of ['#ac-area', '#ac-town']) $(s).addEventListener('change', () => { chosen++; });
    window.AVPoint.connect({
      box: $('#ac-point'), input: f.elements.point, status: $('#ac-point-status'), mark: $('#ac-point-mark'), clear: $('#ac-point-clear'), radius: 40,
      place: () => ({ ...locations.find((l) => l.label === f.elements.location.value), label: String(chosen) }),
      onChange: async (lat, lon) => {
        const point = f.elements.point.value;
        const row = lat === null ? null : await placeAt(lat, lon, locations);
        if (!row || !f.isConnected || f.elements.point.value !== point) return;
        f.elements.location.value = row.label;
        f.elements.location.dispatchEvent(new Event('av-sync'));
        $('#ac-area').removeAttribute('aria-invalid');
      }
    });
    // Al copiar, la imagen no se comparte: si se borra una actividad, se borra la suya.
    let img = copy ? null : v.img;
    let blob = null;
    const paintImage = () => {
      const src = blob ? URL.createObjectURL(blob) : img ? imageUrl(img) : null;
      $('#ac-image').innerHTML = src ? `<div class="av-image-preview"><img src="${esc(src)}" alt="Imagen de la actividad"><button type="button" class="av-link-button" data-noimage>Quitar</button></div>` : '';
      $('#ac-file').hidden = Boolean(src);
    };
    const sync = () => {
      const mode = f.elements.mode.value;
      $('#ac-place').hidden = mode === 'online';
      $('#ac-join').hidden = mode === 'in_person';
      $('#ac-join-url').hidden = f.elements.join.value !== 'public';
      $('#ac-price-box').hidden = f.elements.cost.value !== 'paid';
      f.elements.ends_on.min = f.elements.starts_on.value || A.today();
    };
    const fail = (text, el) => {
      const box = $('.av-form-error');
      box.textContent = text;
      box.hidden = !text;
      if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
    };
    paintImage();
    sync();
    f.addEventListener('change', async (ev) => {
      ev.target.removeAttribute('aria-invalid');
      sync();
      if (ev.target.id !== 'ac-file' || !ev.target.files[0]) return;
      try { blob = await shrink(ev.target.files[0]); fail(''); } catch (err) { blob = null; fail(err.message); }
      ev.target.value = '';
      paintImage();
    });
    $('#ac-image').addEventListener('click', (ev) => {
      if (!ev.target.closest('[data-noimage]')) return;
      img = blob = null;
      paintImage();
      $('#ac-file').focus();
    });
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      f.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
      const e = f.elements;
      const seen = (el) => !el.closest('[hidden]');
      const missing = [[e.title, 'Falta el título.'], [e.topic, 'Elige un tema.'], [e.starts_on, 'Falta el día.'],
        [$('#ac-area'), 'Elige la isla.'], [e.address, 'Falta la dirección o el punto de encuentro.'], [e.join_url, 'Pon el enlace de videoconferencia o elige que se da al apuntarse.'], [e.price, 'Escribe el precio.']]
        .find(([el]) => seen(el) && !el.value.trim());
      if (missing) { fail(missing[1], missing[0]); return; }
      for (const el of [e.url, e.join_url]) if (el.value.trim() && !/^[a-z]+:\/\//i.test(el.value.trim())) el.value = 'https://' + el.value.trim();
      const bad = [...f.querySelectorAll('input:not([type=hidden])')].find((el) => seen(el) && !el.checkValidity());
      if (bad) { fail(bad.validationMessage, bad); return; }
      if (e.mode.value !== 'in_person' && e.join.value === 'later' && !e.url.value.trim() && !e.contact.value.trim()) {
        fail('Para que puedan apuntarse y recibir el enlace, pon la página web del evento o un contacto.', e.url);
        return;
      }

      const button = f.querySelector('[type=submit]');
      button.disabled = true;
      fail('');
      let uploaded = null;
      try {
        if (blob) {
          const ext = { 'image/webp': 'webp', 'image/png': 'png' }[blob.type] || 'jpg';
          uploaded = `actividades/${item.id}/${crypto.randomUUID()}.${ext}`;
          const up = await files().upload(uploaded, blob, { contentType: blob.type });
          if (up.error) { uploaded = null; throw new Error('No se ha podido subir la imagen. Vuelve a probar o guarda sin ella.'); }
        }
        const payload = Object.fromEntries(['title', 'description', 'topic', 'starts_on', 'starts_at', 'ends_on', 'ends_at', 'mode',
          'location', 'address', 'join_url', 'cost', 'price', 'url', 'contact'].map((k) => [k, e[k].value]));
        if (e.join.value === 'later') payload.join_url = '';
        [payload.lat, payload.lon] = e.point.value ? e.point.value.split(',') : ['', ''];
        payload.img = uploaded || img;
        const { data, error } = await sb.rpc('save_activity', { p_item: item.id, p_id: a && !copy ? a.id : null, payload });
        if (error) throw new Error(error.message || 'No se ha podido guardar.');
        // La que se ve en la agenda no se borra hasta que se apruebe la nueva.
        if (a && !copy) {
          const keep = [payload.img, a.status === 'published' ? a.img : null];
          await removeImages([a.img, a.proposed?.img].filter((x) => !keep.includes(x)));
        }
        await load();
        const text = data.status === 'pending' ? 'Enviada. Saldrá en la agenda cuando el equipo la apruebe.'
          : data.proposed ? 'Enviado. En la agenda se sigue viendo la versión anterior hasta que el equipo apruebe los cambios.'
            : 'Guardado. Coincide con lo que ya se ve en la agenda.';
        list(text);
        window.scrollTo({ top: 0 });
      } catch (err) {
        if (uploaded) await removeImages([uploaded]);
        button.disabled = false;
        fail(err.message);
      }
    });
    view.querySelector('#ac-form h2').focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }

  async function removeImages(paths) {
    const list = [...new Set(paths.filter(Boolean))];
    if (list.length) await files().remove(list);
  }

  async function shrink(file) {
    const pic = await createImageBitmap(file).catch(() => { throw new Error('Esa imagen no se puede abrir. Prueba con otra en JPG o PNG.'); });
    const scale = Math.min(1, 1400 / Math.max(pic.width, pic.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(pic.width * scale));
    canvas.height = Math.max(1, Math.round(pic.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';           // un cartel transparente no se queda en negro
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(pic, 0, 0, canvas.width, canvas.height);
    // Safari no escribe webp y devuelve un png enorme: entonces, jpg.
    for (const type of ['image/webp', 'image/jpeg']) {
      const out = await new Promise((r) => { canvas.toBlob(r, type, 0.85); });
      if (out && out.type === type && out.size < LIMIT) return out;
    }
    throw new Error('La imagen pesa demasiado. Prueba con otra más pequeña.');
  }

  view.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-actividad]');
    if (!b) return;
    const act = b.dataset.actividad;
    const a = mine.find((x) => x.id === Number(b.dataset.id));
    if (act === 'nueva') form();
    else if (act === 'volver') list();
    else if (act === 'editar') form(a);
    else if (act === 'repetir') form(a, true);
    else {
      if (act === 'cancelar' && !confirm(`¿Marcar «${a.title}» como cancelada? Se verá así en la agenda desde ahora.`)) return;
      if (act === 'borrar' && !confirm(`¿Borrar «${a.title}»? No se puede deshacer.`)) return;
      b.disabled = true;
      const { data, error } = act === 'borrar' ? await sb.rpc('delete_activity', { p_id: a.id })
        : await sb.rpc('cancel_activity', { p_id: a.id, p_cancelled: act === 'cancelar' });
      if (!error && data && act === 'borrar') await removeImages([a.img, a.proposed?.img]);
      await load();
      list(error || !data ? 'No se ha podido hacer. Vuelve a probar.'
        : { borrar: 'Borrada.', cancelar: 'Marcada como cancelada.', reanudar: 'Ya no sale como cancelada.' }[act]);
    }
  });

  return { load, reason, upcoming, open: (it, at = null) => { item = it; if (at) form(null, false, at); else list(); } };
}

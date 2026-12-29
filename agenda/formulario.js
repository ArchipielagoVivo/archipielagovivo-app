/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Formulario de una actividad
 * Lo usan mi-ficha/ (quien lleva la ficha) y el panel (el equipo). Qué se
 * admite lo decide la base de datos (clean_activity), no esta página.
 */
import { placeAt } from './punto.js';

const A = window.AVAgenda;
const LIMIT = 1.9 * 1024 * 1024;      // el almacén admite 2 MB

export function initActivityForm({ sb, cfg, esc }) {
  const files = () => sb.storage.from(cfg.imagesBucket || 'item-images');
  const imageUrl = (img) => files().getPublicUrl(img).data.publicUrl;
  let locations = null;

  const field = (id, label, control, help = '') => `<div class="av-field"><label for="ac-${id}">${label}</label>
    ${help ? `<p class="av-help" id="ac-${id}-help">${help}</p>` : ''}${control}</div>`;
  const input = (id, v, attrs = '') => `<input id="ac-${id}" name="${id}" value="${esc(v ?? '')}" ${attrs}>`;
  const select = (id, options, value) => `<select id="ac-${id}" name="${id}" required aria-describedby="ac-${id}-help"><option value="">Elige una opción…</option>${options.map((t) =>
    `<option${t === value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const radios = (name, title, options, value, off = false) => `<fieldset class="av-field"${off ? ' disabled' : ''}><legend>${title}</legend><div class="ac-radios">${options.map(([v, text]) =>
    `<label class="av-option"><input type="radio" name="${name}" value="${v}"${v === value ? ' checked' : ''}> ${text}</label>`).join('')}</div></fieldset>`;

  // view    dónde se pinta; bar, HTML que va encima
  // a       la que se cambia o se copia; copy: es una nueva a partir de otra
  // at      [lat, lon] marcado en el mapa de la web para una nueva
  // team    la cambia el equipo: puede tocar la fecha de una que ya pasó
  // save    (payload) → { data, error } de la base de datos
  // onSaved (data), onBack () y onFail (texto) si no se puede abrir
  async function open({ view, bar = '', item, a = null, copy = false, at = null, team = false, save, onSaved, onBack, onFail }) {
    if (!locations) {
      const { data, error } = await sb.from('locations').select('label,area,locality,level');
      if (error) { onFail('No se ha podido abrir el formulario. Vuelve a probar en un momento.'); return; }
      locations = data;
    }
    const v = a ? { ...a } : { mode: 'in_person', cost: 'free' };
    if (at) Object.assign(v, { lat: at[0], lon: at[1], location: (await placeAt(at[0], at[1], locations))?.label });
    const past = Boolean(a) && !copy && (a.ends_on || a.starts_on) < A.today();
    const locked = past && !team;
    const from = team || past ? '' : a && !copy && a.starts_on < A.today() ? a.starts_on : A.today();
    const words = window.AVPlace.words();
    const topics = [...new Set([...(cfg.agenda.topics || []), ...(v.topic ? [v.topic] : [])])];
    const kinds = [...new Set([...cfg.agenda.kinds, ...(v.kind ? [v.kind] : [])])];
    const duration = v.open_ended ? 'open' : v.ends_on && v.ends_on !== v.starts_on ? 'several' : 'one';
    const url = 'type="url" inputmode="url" maxlength="500" placeholder="https://"';
    view.innerHTML = `${bar}<form class="mf-card" id="ac-form" novalidate>
      <h2 tabindex="-1">${a && !copy ? 'Cambiar la actividad' : 'Nueva actividad'}</h2>
      ${field('title', 'Título', input('title', v.title, 'type="text" required maxlength="120"'))}
      ${field('description', 'Descripción', `<textarea id="ac-description" name="description" rows="5" maxlength="2000">${esc(v.description ?? '')}</textarea>`)}
      ${field('kind', 'Tipo', select('kind', kinds, v.kind), 'Qué es')}
      ${field('topic', 'Tema', select('topic', topics, v.topic), 'De qué trata')}
      <div class="ac-when">
        ${field('starts_on', 'Día', input('starts_on', copy ? '' : v.starts_on, `type="date" required min="${from}"${locked ? ' disabled' : ''}`))}
        ${field('starts_at', 'Empieza', input('starts_at', v.starts_at, 'type="time"'))}
        ${field('ends_at', 'Acaba', input('ends_at', v.ends_at, 'type="time"'))}
      </div>
      <p class="av-help">Las horas son opcionales. Si solo tiene fecha, déjalas vacías.</p>
      ${radios('duration', '¿Cuánto dura?', [['one', 'Un día'], ['several', 'Varios días'], ['open', 'Sin fecha de fin']], duration, locked)}
      <div id="ac-last">${field('ends_on', 'Último día', input('ends_on', copy ? '' : v.ends_on, `type="date"${locked ? ' disabled' : ''}`))}</div>
      <p class="av-help" id="ac-open">En la agenda pondrá «Desde el…». Cuando termine, ponle el último día.</p>
      ${locked ? '<p class="av-help">Ya pasó, así que el día no se cambia. Para repetirla, usa «Copiar en otra fecha».</p>' : ''}
      ${radios('mode', 'Modalidad', Object.entries(A.MODES), v.mode)}
      <div id="ac-place">
        <div class="ac-two"><div class="av-field"><label for="ac-area">${esc(words.area)}</label><select id="ac-area"></select></div>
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
      <div id="ac-join">${radios('call_link', '¿Hay videoconferencia?', [['none', 'No'], ['later', 'Sí, el enlace se da al apuntarse'], ['public', 'Sí, mostrar el enlace en la agenda']], a && a.mode !== 'in_person' ? v.call_link : '')}
        <div id="ac-join-url">${field('join_url', 'Enlace', input('join_url', v.join_url, url + ' aria-describedby="ac-join_url-help"'), 'Cualquiera que vea la agenda podrá entrar.')}</div></div>
      ${radios('cost', 'Coste', [['free', 'Gratis'], ['donation', 'Aportación voluntaria'], ['paid', 'Precio']], v.cost)}
      <div id="ac-price-box">${field('price', 'Precio', input('price', v.price, 'type="text" maxlength="80" placeholder="Por ejemplo: 5 €"'))}</div>
      ${field('url', 'Página web del evento (opcional)', input('url', v.url, url))}
      ${field('contact', 'Contacto (opcional)', input('contact', v.contact, 'type="text" maxlength="200" placeholder="Correo, teléfono o enlace a una red" aria-describedby="ac-contact-help"'), 'Todo el mundo lo verá en la agenda. No usamos el correo privado de la ficha.')}
      <div class="av-field"><label for="ac-file">Cartel o imagen (opcional)</label>
        <div id="ac-image"></div><input type="file" id="ac-file" accept="image/png,image/jpeg,image/webp"></div>
      <p class="av-form-error" role="alert" hidden></p>
      <div class="av-nav"><button type="button" class="button button-secondary" data-back>Volver</button>
        <button type="submit" class="button button-primary">${a && !copy ? 'Guardar los cambios' : 'Publicar'}</button></div></form>`;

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
      $('#ac-join-url').hidden = f.elements.call_link.value !== 'public';
      $('#ac-price-box').hidden = f.elements.cost.value !== 'paid';
      const long = f.elements.duration.value;
      $('#ac-last').hidden = long !== 'several';
      $('#ac-open').hidden = long !== 'open';
      // Una que sigue abierta puede haber empezado antes; y al cerrarla, haber terminado ya.
      f.elements.starts_on.min = long === 'open' || (v.open_ended && !copy) ? '' : from;
      f.elements.ends_on.min = f.elements.starts_on.value || from;
    };
    const fail = (text, el) => {
      const box = $('.av-form-error');
      box.textContent = text;
      box.hidden = !text;
      if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
    };
    paintImage();
    sync();
    f.querySelector('[data-back]').addEventListener('click', onBack);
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
      const missing = [[e.title, 'Falta el título.'], [e.kind, 'Elige un tipo.'], [e.topic, 'Elige un tema.'], [e.starts_on, 'Falta el día.'], [e.ends_on, 'Falta el último día.'],
        [$('#ac-area'), 'Elige la isla.'], [e.address, 'Falta la dirección o el punto de encuentro.'], [e.join_url, 'Pon el enlace de videoconferencia o elige otra opción.'], [e.price, 'Escribe el precio.']]
        .find(([el]) => seen(el) && !el.value.trim());
      if (missing) { fail(missing[1], missing[0]); return; }
      if (e.mode.value !== 'in_person' && !e.call_link.value) { fail('Elige si hay videoconferencia.', e.call_link[0]); return; }
      for (const el of [e.url, e.join_url]) if (el.value.trim() && !/^[a-z]+:\/\//i.test(el.value.trim())) el.value = 'https://' + el.value.trim();
      const bad = [...f.querySelectorAll('input:not([type=hidden])')].find((el) => seen(el) && !el.checkValidity());
      if (bad) { fail(bad.validationMessage, bad); return; }
      if (e.mode.value !== 'in_person' && e.call_link.value === 'later' && !e.url.value.trim() && !e.contact.value.trim()) {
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
        const payload = Object.fromEntries(['title', 'description', 'kind', 'topic', 'starts_on', 'starts_at', 'ends_on', 'ends_at', 'mode',
          'location', 'address', 'call_link', 'join_url', 'cost', 'price', 'url', 'contact'].map((k) => [k, e[k].value]));
        payload.open_ended = e.duration.value === 'open';
        if (e.duration.value !== 'several') payload.ends_on = '';
        if (e.call_link.value !== 'public') payload.join_url = '';
        [payload.lat, payload.lon] = e.point.value ? e.point.value.split(',') : ['', ''];
        payload.img = uploaded || img;
        const { data, error } = await save(payload);
        if (error) throw new Error(error.message || 'No se ha podido guardar.');
        uploaded = null;
        if (a && !copy && a.img && a.img !== payload.img) await removeImages([a.img]);
        await onSaved(data);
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

  return { open, removeImages };
}

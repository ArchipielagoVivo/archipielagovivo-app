/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Rellenar el formulario desde un enlace o un cartel
 * En el panel y en «Mi ficha». Lo lee la función event-draft; aquí se propone en los
 * campos vacíos, marcado, y la persona lo revisa antes de publicar.
 */
import { allTowns } from './punto.js';

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Las capitales dan nombre a su provincia: «Arico, Santa Cruz de Tenerife» es Arico.
const CAPITALS = ['santa cruz de tenerife', 'las palmas de gran canaria'];

/**
 * El lugar que nombra un texto → { row, town } o null. `row`, de la lista: el
 * municipio o, si no está claro o no está en ella, su isla. `towns`, todos los
 * municipios ([{ name, island }]): la isla sale del municipio, no de la que diga
 * el texto, porque el modelo la confunde.
 */
export function guessPlace(text, locations, towns = []) {
  const listed = locations.filter((l) => l.level === 'locality').map((l) => ({ name: l.locality, area: l.area, row: l }));
  const all = [...listed, ...towns.filter((t) => !listed.some((l) => l.area === t.island && plain(l.name) === plain(t.name)))
    .map((t) => ({ name: t.name, area: t.island, row: null }))];
  const island = (area) => locations.find((l) => l.level === 'area' && l.area === area);
  const answer = (t) => { const row = t.row || island(t.area); return row ? { row, town: t.name } : null; };
  const areas = [...new Set(locations.map((l) => l.area))].filter((a) => a && ` ${plain(text)} `.includes(` ${plain(a)} `));

  // Un trozo que es justo el nombre de un municipio.
  const parts = String(text ?? '').split(/[,;()\n]/).map(plain);
  let exact = all.filter((t) => parts.includes(plain(t.name)));
  if (exact.length > 1) exact = exact.filter((t) => !CAPITALS.includes(plain(t.name)));
  if (exact.length === 1) {
    // «San Bartolomé, Gran Canaria» es San Bartolomé de Tirajana, no el de Lanzarote.
    const longer = areas.includes(exact[0].area) ? [] : all.filter((t) => areas.includes(t.area) && plain(t.name).startsWith(`${plain(exact[0].name)} `));
    return answer(longer.length === 1 ? longer[0] : exact[0]);
  }

  // Dentro de una frase, solo con mayúscula: «Haría» y «Antigua» también son palabras.
  const flat = String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const named = (name) => [...flat.matchAll(new RegExp(`(?<![A-Za-z0-9])${plain(name).replace(/ /g, '\\s+')}(?![A-Za-z0-9])`, 'gi'))]
    .some(([m]) => /[A-Z]\S*$/.test(m));
  let found = all.filter((t) => named(t.name));
  if (areas.length) found = found.filter((t) => areas.includes(t.area));
  // «San Cristóbal de La Laguna» y «La Laguna»: vale el nombre más largo.
  found = found.filter((t) => !found.some((o) => plain(o.name).length > plain(t.name).length && plain(o.name).includes(plain(t.name))));
  if (found.length === 1) return answer(found[0]);
  const area = areas.length === 1 ? areas[0] : found.length && found.every((t) => t.area === found[0].area) ? found[0].area : null;
  const row = area && island(area);
  return row ? { row, town: null } : null;
}

/** La entidad del mapa que se llama igual que quien organiza, si hay una sola. */
export function sameOrganizer(name, organizers) {
  const found = organizers.filter((o) => plain(o.name) === plain(name));
  return plain(name) && found.length === 1 ? found[0] : null;
}

const fecha = (s) => s.replace(/^(\d{4})-(\d\d)-(\d\d)/, (_, y, m, d) => `${Number(d)}/${Number(m)}/${y}`);

/** El enlace sin lo que solo sirve para seguir a quien lo comparte. */
export function cleanLink(url) {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_.*|fbclid|gclid|mibextid|igsh|igshid)$/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch { return ''; }
}

export const linkBox = `<div class="ac-read-box"><div class="av-field"><label for="ac-from">Rellenar desde un enlace (opcional)</label>
  <p class="av-help" id="ac-from-help">Pega la dirección de la página del evento: se copian el título, el texto, la fecha y el cartel que publique.</p>
  <div class="ac-from"><input type="text" id="ac-from" autocomplete="off" inputmode="url" maxlength="2000" placeholder="https://" aria-describedby="ac-from-help">
    <button type="button" class="button button-secondary" id="ac-from-go">Leer</button></div></div>
  <p class="ac-read-msg" id="ac-read-msg" role="status"></p></div>`;
export const posterBox = `<div id="ac-poster-box" hidden><button type="button" class="button button-secondary" id="ac-poster-go">Leer el cartel</button>
  <p class="av-help">Rellena lo que esté vacío. Para leerla, la imagen se envía a Cloudflare.</p></div>`;

// f          el formulario, con linkBox y posterBox dentro
// poster     () → la imagen elegida (Blob) o null
// setPoster  (blob) la pone como cartel
export function connectReader({ sb, f, esc, organizers, locations, noItem, poster, setPoster, sync }) {
  const $ = (s) => f.querySelector(s);
  const e = f.elements;
  const msg = $('#ac-read-msg');
  const buttons = [$('#ac-from-go'), $('#ac-poster-go')];
  let ready = false, busy = false, pageText = '';

  async function call(body) {
    const { data, error } = await sb.functions.invoke('event-draft', { body });
    if (error) {
      const said = await error.context?.json?.().catch(() => null);
      throw Object.assign(new Error(said?.error || 'No se ha podido leer. Rellénalo a mano.'), { keep: said?.keep });
    }
    return data;
  }
  const say = (text, bad = false) => { msg.textContent = text; msg.classList.toggle('is-bad', bad); };
  const boxOf = (el) => el.closest('.av-field');
  function mark(el) {
    const box = boxOf(el);
    if (!box || box.classList.contains('ac-proposed')) return;
    box.classList.add('ac-proposed');
    (box.querySelector('label, legend')).insertAdjacentHTML('beforeend', ' <span class="ac-tag">Revisar</span>');
  }
  const unmark = (box) => { box?.classList.remove('ac-proposed'); box?.querySelector('.ac-tag')?.remove(); };
  // Lo que toca la persona ya está revisado, y no se vuelve a tocar.
  const touched = new Set();
  for (const type of ['input', 'change']) {
    f.addEventListener(type, (ev) => {
      if (!ev.isTrusted) return;
      touched.add(ev.target.name || ev.target.id);
      unmark(boxOf(ev.target));
    });
  }

  function put(name, value) {
    const el = e[name];
    if (!value || touched.has(name) || el.value.trim()) return;
    if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === value)) return;
    el.value = value;
    el.removeAttribute('aria-invalid');
    mark(el);
  }
  // Las opciones ya vienen con una elegida: se cambia si nadie la ha tocado.
  function choose(name, value) {
    if (!value || touched.has(name) || boxOf(e[name][0]).classList.contains('ac-proposed')) return;
    e[name].value = value;
    mark(e[name][0]);
  }

  const official = allTowns();
  async function fill(d) {
    const towns = await official;
    const notes = [];
    if (organizers && d.organizer && !touched.has('item_id') && !e.item_id.value) {
      const known = sameOrganizer(d.organizer, organizers);
      e.item_id.value = known ? known.id : noItem;
      mark(e.item_id);
      if (!known) put('organizer', d.organizer);
    }
    for (const k of ['title', 'description', 'kind', 'topic']) put(k, d[k]);
    const day = !e.starts_on.value;
    put('starts_on', d.starts_on);
    if (day && d.starts_on) {
      if (d.starts_on < window.AVAgenda.today()) notes.push('La fecha ya pasó: comprueba el día y el año.');
      put('starts_at', d.starts_at);
      put('ends_at', d.ends_at);
      if (d.ends_on > d.starts_on) { choose('duration', 'several'); put('ends_on', d.ends_on); }
      if (d.other_dates?.length) notes.push(`Hay más fechas: ${d.other_dates.map(fecha).join('; ')}. Publica esta y después usa «${organizers ? 'Añadir otra fecha' : 'Copiar en otra fecha'}».`);
    }
    choose('mode', d.mode);
    choose('cost', d.cost);
    if (e.cost.value === 'paid') put('price', d.price);
    if (e.mode.value !== 'online') {
      const place = !touched.has('ac-area') && !touched.has('ac-town') && !e.location.value && (guessPlace([d.place, d.address].join(', '), locations, towns) || guessPlace([d.title, d.description].join('\n'), locations, towns));
      if (place) {
        e.location.value = place.row.label;
        e.location.dispatchEvent(new Event('av-sync'));
        mark($('#ac-area'));
        if (place.row.level === 'locality') mark($('#ac-town'));
      }
      // Si el municipio no está entre las ubicaciones, que al menos se lea.
      const lost = place && place.town && place.row.level === 'area' && !plain(d.address).includes(plain(place.town)) ? place.town : '';
      put('address', [d.address, lost].filter(Boolean).join(', '));
    }
    if (d.contacts?.length && !e.contact.value) {
      $('#ac-found')?.remove();
      boxOf(e.contact).insertAdjacentHTML('beforeend', `<div id="ac-found"><p class="av-help">Aparece esto. Ponlo solo si está publicado para el evento y no es el dato privado de una persona:</p>${d.contacts.map((c) =>
        `<button type="button" class="av-link-button" data-contact="${esc(c)}">Poner ${esc(c)}</button>`).join('<br>')}</div>`);
      notes.push('Hay datos de contacto: decide abajo si se ponen.');
    }
    sync();
    const n = f.querySelectorAll('.ac-proposed').length;
    return [n ? 'Revisa lo marcado antes de publicar: puede haber errores.' : 'No se han encontrado datos del evento. Rellénalo a mano.', ...notes].join(' ');
  }
  f.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-contact]');
    if (!b) return;
    e.contact.value = b.dataset.contact;
    touched.add('contact');
    $('#ac-found').remove();
    e.contact.focus();
  });

  async function run(button, work) {
    if (busy) return;
    busy = true;
    buttons.forEach((b) => { b.disabled = true; });
    const text = button.textContent;
    button.textContent = 'Leyendo…';
    say('');
    try {
      const said = await work();
      if (f.isConnected && said) { say(said); msg.scrollIntoView({ block: 'nearest' }); }
    } catch (err) { say(err.message, true); msg.scrollIntoView({ block: 'nearest' }); }
    button.textContent = text;
    buttons.forEach((b) => { b.disabled = false; });
    busy = false;
    changed();
  }

  // El de un intento anterior se cambia; el que puso la persona, no.
  function putLink(url) {
    const link = cleanLink(url);
    if (!link || link.length > 500) return false;
    if (boxOf(e.url).classList.contains('ac-proposed')) e.url.value = '';
    put('url', link);
    return e.url.value === link;
  }

  async function readLink() {
    const box = $('#ac-from');
    let url = box.value.trim();
    if (!url) { box.focus(); return; }
    if (!/^[a-z]+:\/\//i.test(url)) url = `https://${url}`;
    await run($('#ac-from-go'), async () => {
      const got = await call({ action: 'link', url }).catch((err) => {
        if (err.keep && f.isConnected && putLink(url)) err.message += ' El enlace se queda en «Información o inscripción».';
        throw err;
      });
      if (!f.isConnected) return '';
      pageText = got.text || '';
      if (got.image && !poster()) await setPoster(await (await fetch(got.image)).blob());
      const said = await fill(got.draft);
      putLink(got.url);
      return got.image && ready ? `${said} Si faltan datos, pulsa «Leer el cartel».` : said;
    });
  }
  $('#ac-from-go').addEventListener('click', readLink);
  $('#ac-from').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); readLink(); } });

  $('#ac-poster-go').addEventListener('click', () => run($('#ac-poster-go'), async () => {
    const blob = poster();
    if (!blob) return '';
    const got = await call({ action: 'poster', image: await jpeg(blob), text: pageText, kinds: names(e.kind), topics: names(e.topic) });
    if (!f.isConnected) return '';
    if (poster() !== blob) return 'Has cambiado el cartel mientras se leía. Vuelve a pulsar «Leer el cartel».';
    return fill(got.draft);
  }));

  const names = (el) => [...el.options].map((o) => o.value).filter(Boolean);
  function changed() { $('#ac-poster-box').hidden = !ready || !poster(); }
  // Sin la clave, o si la función no contesta, el cartel se rellena a mano.
  call({ action: 'state' }).then((s) => { ready = Boolean(s.poster); changed(); }).catch(() => {});
  // Lo que ya se leyó en otro sitio: el cartel que alguien mandó al grupo de Telegram.
  const propose = async (draft) => { say(await fill(draft)); };
  return { changed, propose };
}

async function jpeg(blob) {
  const pic = await createImageBitmap(blob);
  const scale = Math.min(1, 1400 / Math.max(pic.width, pic.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(pic.width * scale));
  canvas.height = Math.max(1, Math.round(pic.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(pic, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

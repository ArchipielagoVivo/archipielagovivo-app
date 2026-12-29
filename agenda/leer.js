/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Rellenar el formulario desde un enlace o un cartel
 * Solo en el panel. Lo lee la función event-draft; aquí se propone en los
 * campos vacíos, marcado, y la persona lo revisa antes de publicar.
 */
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** El lugar de la lista que nombra un texto: municipio si está claro; si no, isla. */
export function guessPlace(text, locations) {
  const has = (name) => name && ` ${plain(text)} `.includes(` ${plain(name)} `);
  const areas = [...new Set(locations.map((l) => l.area).filter(has))]
    // «Las Palmas de Gran Canaria» no es La Palma, ni «San Sebastián de La Gomera» otra isla.
    .filter((x, _, all) => !all.some((y) => y !== x && plain(y).includes(plain(x))));
  let towns = locations.filter((l) => l.level === 'locality' && has(l.locality));
  if (areas.length) towns = towns.filter((l) => areas.includes(l.area));
  // «San Cristóbal de La Laguna» y «La Laguna»: vale el nombre más largo.
  towns = towns.filter((l) => !towns.some((o) => o !== l && plain(o.locality).length > plain(l.locality).length && plain(o.locality).includes(plain(l.locality))));
  if (towns.length === 1) return towns[0];
  const area = areas.length === 1 ? areas[0] : towns.length && towns.every((l) => l.area === towns[0].area) ? towns[0].area : null;
  return (area && locations.find((l) => l.level === 'area' && l.area === area)) || null;
}

/** La entidad del mapa que se llama igual que quien organiza, si hay una sola. */
export function sameOrganizer(name, organizers) {
  const found = organizers.filter((o) => plain(o.name) === plain(name));
  return plain(name) && found.length === 1 ? found[0] : null;
}

const fecha = (s) => s.replace(/^(\d{4})-(\d\d)-(\d\d)/, (_, y, m, d) => `${Number(d)}/${Number(m)}/${y}`);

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
    if (error) throw new Error((await error.context?.json?.().catch(() => null))?.error || 'No se ha podido leer. Rellénalo a mano.');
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

  function fill(d) {
    const notes = [];
    if (d.organizer && !touched.has('item_id') && !e.item_id.value) {
      const known = sameOrganizer(d.organizer, organizers);
      e.item_id.value = known ? known.id : noItem;
      mark(e.item_id);
      if (!known) put('organizer', d.organizer);
    }
    for (const k of ['title', 'description', 'kind']) put(k, d[k]);
    const day = !e.starts_on.value;
    put('starts_on', d.starts_on);
    if (day && d.starts_on) {
      put('starts_at', d.starts_at);
      put('ends_at', d.ends_at);
      if (d.ends_on > d.starts_on) { choose('duration', 'several'); put('ends_on', d.ends_on); }
      if (d.other_dates?.length) notes.push(`Hay más fechas: ${d.other_dates.map(fecha).join('; ')}. Publica esta y después usa «Añadir otra fecha».`);
    }
    choose('mode', d.mode);
    choose('cost', d.cost);
    if (e.cost.value === 'paid') put('price', d.price);
    if (e.mode.value !== 'online') {
      const place = !touched.has('ac-area') && !touched.has('ac-town') && !e.location.value && (guessPlace([d.place, d.address].join(', '), locations) || guessPlace([d.title, d.description].join(', '), locations));
      if (place) {
        e.location.value = place.label;
        e.location.dispatchEvent(new Event('av-sync'));
        mark($('#ac-area'));
        if (place.level === 'locality') mark($('#ac-town'));
      }
      put('address', d.address);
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

  async function readLink() {
    const box = $('#ac-from');
    let url = box.value.trim();
    if (!url) { box.focus(); return; }
    if (!/^[a-z]+:\/\//i.test(url)) url = `https://${url}`;
    await run($('#ac-from-go'), async () => {
      const got = await call({ action: 'link', url });
      if (!f.isConnected) return '';
      pageText = got.text || '';
      if (got.image && !poster()) await setPoster(await (await fetch(got.image)).blob());
      const said = fill(got.draft);
      put('url', got.url.length <= 500 ? got.url : '');
      return got.image && ready ? `${said} Si faltan datos, pulsa «Leer el cartel».` : said;
    });
  }
  $('#ac-from-go').addEventListener('click', readLink);
  $('#ac-from').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); readLink(); } });

  $('#ac-poster-go').addEventListener('click', () => run($('#ac-poster-go'), async () => {
    const blob = poster();
    if (!blob) return '';
    const got = await call({ action: 'poster', image: await jpeg(blob), text: pageText, kinds: [...e.kind.options].map((o) => o.value).filter(Boolean) });
    if (!f.isConnected) return '';
    if (poster() !== blob) return 'Has cambiado el cartel mientras se leía. Vuelve a pulsar «Leer el cartel».';
    return fill(got.draft);
  }));

  function changed() { $('#ac-poster-box').hidden = !ready || !poster(); }
  // Sin la clave, o si la función no contesta, el cartel se rellena a mano.
  call({ action: 'state' }).then((s) => { ready = Boolean(s.poster); changed(); }).catch(() => {});
  return { changed };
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

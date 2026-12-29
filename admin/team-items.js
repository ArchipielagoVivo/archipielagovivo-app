/*
 * ARCHIPIÉLAGO VIVO · PANEL · FICHAS DE OFICIO
 * Sube el Excel de entidades, trae sus logos y escribe a cada una para que
 * acepte, complete o elimine su ficha. Enviar, borrar y descargar logos lo
 * hace la Edge Function team-items, que comprueba el permiso.
 */
import { initImport } from './import.js';
import { places } from './item-table.js';
import { mapTeamWorkbook } from './team-map.js';

const MAX_SIDE = 1200, MIN_SIDE = 300, MAX_SEND = 50, MAX_DM = 1000;

const LABELS = {
  name: 'Nombre', location: 'Lugar', contributor_email: 'Correo de contacto',
  source_reference: 'Fuente', verification_notes: 'Notas internas', logo: 'Logo'
};
const show = (v) => (Array.isArray(v) ? v.join(', ') : String(v ?? ''));

async function toWebp(raw) {
  // Llega sin su tipo, y un SVG no se abre si no se le dice que lo es.
  const svg = /<svg|<\?xml/i.test(await raw.slice(0, 500).text());
  const blob = svg ? new Blob([raw], { type: 'image/svg+xml' }) : raw;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || MIN_SIDE, h = img.naturalHeight || MIN_SIDE;
    const scale = svg ? 600 / Math.max(w, h) : Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/webp', 0.9); });
    if (!out) throw new Error('No se puede convertir');
    return { blob: out, small: Math.max(canvas.width, canvas.height) < MIN_SIDE };
  } finally { URL.revokeObjectURL(url); }
}

export function initTeamItems({ sb, esc, flash, bucket, getTypes, open, find, merge }) {
  const $ = (sel) => document.querySelector(sel);
  const dialog = $('#ti-dialog'), mailForm = $('#ti-mail');
  let rows = [], saved = {}, chosen = [], previewed = 0;

  async function call(body) {
    const { data, error } = await sb.functions.invoke('team-items', { body });
    if (error) {
      const detail = await error.context?.json?.().catch(() => null);
      throw new Error(detail?.error || error.message);
    }
    return data;
  }

  // ---------- Logos ----------
  // Enlace → { blob, small } o { error }. En el ensayo ya se sabe cuáles fallan.
  const logos = new Map();
  async function fetchLogo(url) {
    if (logos.has(url)) return logos.get(url);
    let got;
    try {
      const { data, error } = await sb.functions.invoke('team-items', { body: { action: 'logo', url } });
      if (error || !(data instanceof Blob)) {
        got = { error: (await error?.context?.json?.().catch(() => null))?.error || 'no se puede descargar' };
      } else got = await toWebp(data).catch(() => ({ error: 'la imagen no se puede abrir' }));
    } catch { got = { error: 'no se puede descargar' }; }
    logos.set(url, got);
    return got;
  }

  async function checkLogos(plan, say) {
    logos.clear();
    const urls = [...new Set(plan.items.filter((i) => {
      const r = plan.results.get(i.id);
      return i.logo && (r.result === 'imported' || r.changes?.some((c) => c.field === 'logo'));
    }).map((i) => i.logo))];
    let next = 0, done = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < urls.length) {
        await fetchLogo(urls[next++]);
        say(`Comprobando los logos: ${++done} de ${urls.length}…`);
      }
    }));
    plan.items.forEach((i) => {
      // En una ficha que ya existe, lo vacío del Excel no cuenta.
      if (plan.results.get(i.id).match === 'same') plan.notes.set(i.id, plan.notes.get(i.id).filter((n) => !n.startsWith('Sin ')));
      const got = logos.get(i.logo), notes = plan.notes.get(i.id);
      if (got?.error) notes.push(`Logo: ${got.error}. Pongan otro enlace en el Excel o súbanlo desde la ficha.`);
      else if (got) notes.push(got.small ? 'Logo: se puede traer, pero es muy pequeño y se verá borroso.' : 'Logo: se puede traer.');
    });
  }

  async function bringLogo(item) {
    const got = await fetchLogo(item.logo);
    if (got.error) throw new Error(got.error);
    const path = `${item.id}/logo.webp`;
    const up = await sb.storage.from(bucket).upload(path, got.blob, { upsert: true, contentType: got.blob.type });
    if (up.error) throw up.error;
    const { error } = await sb.rpc('set_team_logo', { p_item: item.id, p_url: item.logo, p_img: path });
    if (error) throw error;
  }

  async function bringLogos(items, say) {
    const withLogo = items.filter((i) => i.logo);
    const lost = [];
    for (const [n, item] of withLogo.entries()) {
      say(`Trayendo logos: ${n + 1} de ${withLogo.length}…`);
      try {
        await bringLogo(item);
      } catch (err) {
        lost.push(`${item.name} (${err.message})`);
        await sb.rpc('set_team_logo', { p_item: item.id, p_url: item.logo });
      }
    }
    say([
      withLogo.length > lost.length ? `Logos traídos: ${withLogo.length - lost.length}.` : '',
      lost.length ? `Sin logo: ${lost.join('; ')}. Corrijan el enlace en el Excel y vuelvan a subirlo, o pongan la imagen desde la ficha.` : ''
    ].filter(Boolean).join(' '));
    logos.clear();
    await load();
  }

  // ---------- Coincidencias con lo que ya hay ----------
  const label = (f) => LABELS[f] || getTypes().find((t) => t.slug === 'entidad')?.fields.find((x) => 'data.' + x.key === f)?.label || f;

  function choices(item, r) {
    const changes = (r.changes || []).filter((c) => c.field !== 'logo' || !logos.get(item.logo)?.error);
    const team = r.match === 'same' || r.match === 'similar';
    const text = {
      same: changes.length ? 'Ya existe. Se cambia lo marcado; lo vacío en el Excel no borra nada.' : 'Ya existe y no hay nada que cambiar.',
      similar: `Comparte nombre, correo, web o red con «${r.detail}». ${changes.length ? 'Si es la misma, elijan «Actualizar»; si es otra, «Añadir otra».' : 'Si es otra entidad, elijan «Añadir otra».'}`,
      theirs: `«${r.detail}» ya es de la entidad: no se toca desde aquí.`,
      merged: `Se unió a «${r.detail}»: no hace falta traerla.`,
      repeated: `Se repite en este archivo («${r.detail}»).`
    }[r.match];
    const list = team && changes.length ? `<ul class="ti-changes">${changes.map((c) => `<li><label>
      <input type="checkbox" data-field="${esc(c.field)}" checked> <strong>${esc(label(c.field))}:</strong>
      ${show(c.before) ? `<del>${esc(show(c.before))}</del> → ` : ''}<ins>${esc(show(c.after))}</ins></label></li>`).join('')}</ul>` : '';
    return {
      options: [...(list ? [['update', 'Actualizar']] : []), ['', 'No tocar'], ['new', 'Añadir otra']],
      value: r.match === 'same' && list ? 'update' : '',
      html: `${esc(text)}${list}${list ? '' : '<br>'}`
    };
  }

  const source = {
    map: mapTeamWorkbook,
    check: checkLogos,
    choices,
    duplicate: (r) => `Ya hay una ficha igual (${r.detail}): vuelvan a subir el archivo para ver los cambios.`,
    call: (_, items, plan, dry) => sb.rpc('import_team_items', { p_items: items, p_dry_run: dry })
  };
  initImport({ box: $('#ti-import'), source, sb, esc, flash, getTypes, afterImport: bringLogos });

  // ---------- Lista ----------
  const date = (d) => new Date(d).toLocaleDateString('es', { dateStyle: 'medium' });
  function state(r) {
    if (r.team_state === 'claimed') return 'Aceptada' + (r.verification_status === 'verified' ? ' y verificada' : ', falta verificarla');
    if (r.team_state === 'declined') return 'Respondieron sin dar permiso: no sale en el mapa';
    if (r.returned_at) return `Pendiente de corregir desde el ${date(r.returned_at)}${r.status === 'active' ? '' : ' · oculta'}`;
    if (r.status !== 'active') return 'Oculta';
    return 'En el mapa, sin respuesta';
  }
  const canWrite = (r) => r.team_state === 'unclaimed' && r.status === 'active' && r.contributor_email && !r.link?.sent_at;

  // ---------- Peticiones por decidir ----------
  let claims = [];
  async function loadClaims() {
    const { data, error } = await sb.from('team_item_claims')
      .select('id, item_id, kind, email, code, place, hid, confirmed_at').eq('status', 'review').order('confirmed_at');
    claims = error ? [] : data;
    $('#ad-n-claims').textContent = claims.length || '';
    const box = $('#ti-claims');
    if (error) flash($('#ti-claims-msg'), 'No se han podido cargar las peticiones: ' + error.message, 'err');
    box.hidden = !claims.length;
    if (!claims.length) return;
    const ids = [...new Set(claims.map((c) => c.item_id))];
    const { data: items } = await sb.from('items').select('id, name, area, status, data, source_reference, contributor_email').in('id', ids);
    const byId = new Map((items || []).map((i) => [i.id, i]));
    $('#ti-claims-list').innerHTML = claims.map((c) => {
      const i = byId.get(c.item_id) || { id: c.item_id, name: c.item_id };
      const links = places(i).map(([name, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`).join(' · ');
      const web = /^https?:\/\/\S+$/i.test(c.place || '');
      const remove = c.kind === 'delete';
      return `<article class="claim"><h3>${remove ? 'Piden quitar' : 'Reclaman'} <button type="button" class="linklike" data-open="${esc(i.id)}">${esc(i.name)}</button></h3>
        <p>${esc(c.email)} · ${esc(date(c.confirmed_at))}${i.contributor_email ? ` · en la ficha consta otro correo: ${esc(i.contributor_email)}` : ''}</p>
        ${remove ? `<p>${i.status !== 'active' ? 'Ahora está oculta.' : '<strong>Sigue en el mapa.</strong>'} Si la borran, no volverá a entrar con otro Excel.</p>`
          : `<p>Código: <strong>${esc(c.code)}</strong>. ${c.place ? `Dicen que está en ${web ? `<a href="${esc(c.place)}" target="_blank" rel="noopener noreferrer">${esc(c.place)}</a>` : `«${esc(c.place)}»`}. Comprueben que ese sitio es de la entidad y no solo que sale el código.` : 'Todavía no han dicho dónde lo han puesto.'}</p>`}
        ${links ? `<p>Lo publicado en la ficha: ${links}</p>` : ''}
        <button type="button" class="${remove ? 'danger' : 'primary'}" data-claim="${c.id}" data-yes="1">${remove ? 'Borrar la ficha' : 'Es suya: darles acceso'}</button>
        <button type="button" data-claim="${c.id}">${remove ? (c.hid ? 'Devolverla al mapa' : 'Dejarla en el mapa') : 'No es suya'}</button></article>`;
    }).join('');
  }
  $('#ti-claims-list').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.open) { open(b.dataset.open); return; }
    const c = claims.find((x) => String(x.id) === b.dataset.claim);
    const approve = !!b.dataset.yes;
    let note = '';
    if (approve) {
      if (!confirm(c.kind === 'delete' ? '¿Borrar la ficha y su imagen? No se puede deshacer.' : `¿Dar acceso a la ficha a ${c.email}? Será su correo de contacto.`)) return;
    } else {
      note = prompt(`Se responderá a ${c.email}. Si quieren, añadan el motivo:`, '');
      if (note === null) return;
    }
    b.closest('.claim').querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try {
      const r = await call({ action: 'resolve', claim: c.id, approve, note });
      flash($('#ti-claims-msg'), r.mailed ? `Hecho. Hemos respondido a ${c.email}.` : `Hecho, pero no ha salido el correo a ${c.email}: escríbanle ustedes.`, r.mailed ? 'ok' : 'err');
    } catch (err) { flash($('#ti-claims-msg'), err.message, 'err'); }
    await load();
  });

  async function load() {
    await loadClaims();
    const [items, links, shares, settings] = await Promise.all([
      sb.from('items').select('id, name, area, locality, img, status, verification_status, team_state, contributor_email, returned_at, created_at')
        .not('team_state', 'is', null).order('created_at', { ascending: false }),
      sb.from('team_item_links').select('item_id, sent_at, sent_to, notes_sent_at'),
      sb.from('team_item_shares').select('item_id, expires_at'),
      sb.from('settings').select('team_mail_subject, team_mail_body, team_share_text').single()
    ]);
    const error = items.error || links.error || shares.error || settings.error;
    if (error) { $('#ti-list').innerHTML = `<p class="empty">Error: ${esc(error.message)}</p>`; return; }
    const byId = new Map(links.data.map((l) => [l.item_id, l]));
    rows = items.data.map((r) => ({ ...r, link: byId.get(r.id),
      until: shares.data.find((s) => s.item_id === r.id && new Date(s.expires_at) > new Date())?.expires_at }));
    // No se pisa lo que alguien esté escribiendo.
    const dirty = Object.keys(saved).some((k) => mailForm.elements[k].value !== (saved[k] ?? ''));
    if (!dirty) for (const [k, v] of Object.entries(settings.data)) mailForm.elements[k].value = v ?? '';
    saved = settings.data;
    render();
  }

  const SHOW = {
    mail: (r) => r.contributor_email, nomail: (r) => !r.contributor_email, unsent: canWrite, nologo: (r) => !r.img
  };
  const byName = (a, b) => a.name.localeCompare(b.name, 'es');
  const SORT = {
    name: byName,
    mail: (a, b) => !a.contributor_email - !b.contributor_email || byName(a, b),
    nomail: (a, b) => !b.contributor_email - !a.contributor_email || byName(a, b),
    nologo: (a, b) => !b.img - !a.img || byName(a, b)
  };
  for (const s of ['#ti-show', '#ti-sort']) $(s).addEventListener('change', () => render());

  function render() {
    const seen = rows.filter(SHOW[$('#ti-show').value] || (() => true));
    if (SORT[$('#ti-sort').value]) seen.sort(SORT[$('#ti-sort').value]);
    // Lo que estaba marcado y sigue a la vista, sigue marcado.
    const on = new Set([...document.querySelectorAll('#ti-list input:checked')].map((c) => c.value));
    $('#ti-count').textContent = rows.length ? `${seen.length} de ${rows.length} fichas · ${rows.filter((r) => r.contributor_email).length} con correo` : '';
    if (rows.length && !seen.length) {
      $('#ti-list').innerHTML = '<p class="hint">Ninguna ficha cumple ese filtro.</p>';
      count();
      return;
    }
    $('#ti-list').innerHTML = rows.length ? `<div class="imp-scroll"><table class="table">
      <thead><tr><th>Escribir</th><th>Entidad</th><th>Respuesta</th><th>Correo</th><th></th></tr></thead><tbody>
      ${seen.map((r) => `<tr>
        <td><input type="checkbox" value="${esc(r.id)}" aria-label="Escribir a ${esc(r.name)}" ${canWrite(r) ? (on.has(r.id) ? 'checked' : '') : 'disabled'}></td>
        <td><button type="button" class="linklike" data-open="${esc(r.id)}">${esc(r.name)}</button><br><small>${esc([r.locality, r.area].filter(Boolean).join(', '))}${r.img ? '' : ' · sin logo'}</small></td>
        <td>${esc(state(r))}${r.until && r.team_state === 'unclaimed' ? `<br><small>Enlace hasta el ${esc(lastDay(r.until))}</small>` : ''}</td>
        <td>${r.link?.sent_at ? `Escrito el ${esc(date(r.link.sent_at))}<br><small>${esc(r.link.sent_to)}</small>`
          : r.contributor_email ? `Sin escribir<br><small>${esc(r.contributor_email)}</small>` : 'Falta el correo'}</td>
        <td>${r.team_state === 'unclaimed' && r.verification_status === 'pending' ? `<button type="button" data-share="${esc(r.id)}">Enlace</button> ` : ''}<button type="button" data-merge="${esc(r.id)}">Fusionar</button> <button type="button" class="danger" data-delete="${esc(r.id)}">Borrar</button></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="hint">Todavía no hay ninguna.</p>';
    count();
  }
  const count = () => {
    chosen = Array.from($('#ti-list').querySelectorAll('input:checked'), (c) => c.value);
    $('#ti-preview').disabled = !chosen.length;
  };
  $('#ti-list').addEventListener('change', count);

  $('#ti-list').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.open) { open(b.dataset.open); return; }
    if (b.dataset.share) { openShare(await find(b.dataset.share)); return; }
    if (b.dataset.merge) { merge(b.dataset.merge); return; }
    const r = rows.find((x) => x.id === b.dataset.delete);
    if (!r || !confirm(`¿Borrar la ficha de «${r.name}» y su imagen? No se puede deshacer, y no volverá a entrar con otro Excel.`)) return;
    b.disabled = true;
    try {
      await call({ action: 'delete', id: r.id });
      flash($('#ti-msg'), `Borrada la ficha de «${r.name}».`, 'ok');
    } catch (err) { flash($('#ti-msg'), err.message, 'err'); }
    await load();
  });

  // ---------- Enlace para copiar ----------
  const shareDialog = $('#sh-dialog');
  let shared = null; // { item, token, expires_at }
  // Caduca a medianoche: el último día que vale es el anterior.
  const lastDay = (d) => new Date(new Date(d) - 6e4).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Atlantic/Canary' });

  function message() {
    const { item, expires_at } = shared;
    const notes = item.returned_at && item.return_note ? `Les pedimos que corrijan o completen esto:\n${item.return_note}` : '';
    let text = shared.template;
    // Sin el enlace no serviría, y las observaciones no se pueden perder.
    if (!text.includes('{link}')) text += '\n\n{link}';
    if (notes && !text.includes('{notes}')) text = text.replace('{link}', '{link}\n\n{notes}');
    const values = { name: item.name, link: link(), until: lastDay(expires_at), notes };
    return text.replace(/\{(name|link|until|notes)\}/g, (_, k) => values[k]).replace(/\n{3,}/g, '\n\n').trim();
  }
  const link = () => `${new URL('../mi-ficha/', location.href).href}#ficha=${shared.token}`;

  function showShare() {
    const on = !!shared.token;
    $('#sh-link').value = on ? link() : '';
    $('#sh-text').value = on ? message() : '';
    size();
    $('#sh-until').textContent = on ? `Vale hasta el ${lastDay(shared.expires_at)}, ese día incluido. Quien tenga el enlace puede responder por la entidad: mándenlo solo a su cuenta.` : 'Anulado: el enlace que mandaron ya no abre la ficha.';
    $('#sh-notes').hidden = !on || !shared.item.returned_at;
    for (const s of ['#sh-revoke', '#sh-copy-link', '#sh-copy-text']) $(s).disabled = !on;
    $('#sh-renew').textContent = on ? 'Alargar a 15 días' : 'Crear otro enlace';
  }
  const size = () => {
    const n = $('#sh-text').value.length;
    $('#sh-size').textContent = n > MAX_DM ? `Tiene ${n} caracteres e Instagram admite ${MAX_DM} por mensaje: acórtenlo o mándenlo en dos.` : '';
  };
  $('#sh-text').addEventListener('input', size);
  async function getShare(renew = false) {
    const { data, error } = await sb.rpc('share_team_item', { p_item: shared.item.id, p_renew: renew });
    if (error) throw error;
    Object.assign(shared, data);
    showShare();
  }
  async function openShare(item) {
    if (!item) return;
    shared = { item };
    $('#sh-title').textContent = `Enlace para ${item.name}`;
    const links = places(item).map(([name, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`).join(' · ');
    $('#sh-places').innerHTML = links ? `Dónde escribirles: ${links}` : 'La ficha no tiene web ni redes a las que escribir.';
    showShare();
    $('#sh-until').textContent = '';
    flash($('#sh-msg'), '');
    shareDialog.showModal();
    await act(async () => {
      const { data, error } = await sb.from('settings').select('team_share_text').single();
      if (error) throw error;
      shared.template = data.team_share_text || '';
      await getShare();
    });
  }
  async function act(fn, done = '') {
    try { await fn(); flash($('#sh-msg'), done, 'ok'); } catch (err) { flash($('#sh-msg'), err.message, 'err'); }
  }
  async function copy(field, done) {
    try { await navigator.clipboard.writeText(field.value); flash($('#sh-msg'), done, 'ok'); } catch {
      // Sin permiso para el portapapeles, queda seleccionado para copiarlo a mano.
      field.focus();
      field.select();
      flash($('#sh-msg'), 'El navegador no deja copiar. Está seleccionado: cópienlo a mano.', 'err');
    }
  }
  $('#sh-copy-link').addEventListener('click', () => copy($('#sh-link'), 'Enlace copiado.'));
  $('#sh-copy-text').addEventListener('click', () => copy($('#sh-text'), 'Mensaje copiado.'));
  $('#sh-renew').addEventListener('click', () => {
    const had = !!shared.token;
    act(() => getShare(had), had ? 'Es el mismo enlace, con otra fecha. Copien otra vez el mensaje si la quieren al día.' : 'Enlace nuevo creado.');
  });
  $('#sh-revoke').addEventListener('click', () => {
    if (!confirm('¿Anular el enlace? Si ya lo mandaron, dejará de abrir la ficha.')) return;
    act(async () => {
      const { error } = await sb.rpc('revoke_team_item_share', { p_item: shared.item.id });
      if (error) throw error;
      shared.token = null;
      showShare();
    }, 'Enlace anulado.');
  });
  $('#sh-clear').addEventListener('click', () => {
    if (!confirm('¿Quitar las observaciones? La ficha deja de estar «Pendiente de corregir».')) return;
    act(async () => {
      const { data, error } = await sb.from('items').update({ returned_at: null }).eq('id', shared.item.id).select('id');
      if (error || !data.length) throw new Error(error?.message || 'No se han podido quitar.');
      shared.item = { ...shared.item, returned_at: null };
      showShare();
    }, 'Observaciones quitadas.');
  });
  shareDialog.addEventListener('click', (ev) => { if (ev.target.closest('[data-close]')) shareDialog.close(); });
  shareDialog.addEventListener('close', () => { if (!$('#view-team-items').hidden) load(); });

  // ---------- Devolver con observaciones ----------
  // Qué va a pasar, antes de enviarlo.
  async function aboutReturn(item) {
    if (!item.contributor_email) {
      return 'Esta ficha no tiene correo. Las observaciones quedan guardadas y salen en el mensaje para copiar y al abrir el enlace. La ficha queda «Pendiente de corregir».';
    }
    const { data } = await sb.from('team_item_links').select('sent_at, sent_to, notes_sent_at').eq('item_id', item.id).single();
    const last = data?.notes_sent_at || data?.sent_at;
    return `Le llegará un correo a <strong>${esc(item.contributor_email)}</strong>, el de la entidad, con estas observaciones y su enlace para completar la ficha. ${last
      ? `Ya se les escribió el ${esc(date(last))}.`
      : 'Es el primer correo que reciben: también explica por qué añadimos la ficha y cómo eliminarla. Cuenta como el correo tipo, que ya no hará falta enviar.'} La ficha queda «Pendiente de corregir» hasta que respondan.`;
  }
  async function sendBack(item, note) {
    const r = await call({ action: 'return', id: item.id, note });
    if (r.result === 'same') throw new Error(`Esas mismas observaciones ya se enviaron el ${date(r.at)}.`);
    if (r.result === 'soon') throw new Error('Ya se les escribieron observaciones en las últimas 24 horas. Esperen un día para mandar otras.');
    if (r.result === 'gone') throw new Error('La entidad ya respondió o la ficha está rechazada. Recarguen la página.');
    return r;
  }

  // ---------- Correo ----------
  async function saveMail() {
    const patch = Object.fromEntries(Object.keys(saved).map((k) => [k, mailForm.elements[k].value.trim()]));
    if (Object.values(patch).some((v) => !v)) throw new Error('Escriban el asunto y el texto del correo, y el mensaje para copiar.');
    const { data, error } = await sb.from('settings').update(patch).eq('id', true).select('id');
    if (error || !data.length) throw new Error(error?.message || 'Solo la administración puede cambiar el texto.');
    Object.assign(saved, patch);
    for (const [k, v] of Object.entries(patch)) mailForm.elements[k].value = v;
  }
  mailForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try { await saveMail(); flash($('#ti-mail-msg'), 'Guardado.', 'ok'); } catch (err) { flash($('#ti-mail-msg'), err.message, 'err'); }
  });

  async function preview() {
    const turn = ++previewed;
    $('#ti-send').disabled = true;
    flash($('#ti-send-msg'), 'Un momento…');
    try {
      const r = await call({ action: 'preview', id: $('#ti-who').value });
      if (turn !== previewed) return;
      $('#ti-head').innerHTML = `<strong>Para:</strong> ${esc(r.to)}<br><strong>Asunto:</strong> ${esc(r.subject)}`;
      $('#ti-frame').srcdoc = r.html;
      flash($('#ti-send-msg'), '');
      $('#ti-send').disabled = false;
    } catch (err) { if (turn === previewed) flash($('#ti-send-msg'), err.message, 'err'); }
  }

  // Se guarda antes de enseñarlo: lo que se ve es lo que sale.
  $('#ti-preview').addEventListener('click', async () => {
    if (chosen.length > MAX_SEND) { flash($('#ti-msg'), `Como mucho ${MAX_SEND} cada vez.`, 'err'); return; }
    try { await saveMail(); } catch (err) { flash($('#ti-msg'), err.message, 'err'); return; }
    flash($('#ti-msg'), '');
    $('#ti-who').innerHTML = chosen.map((id) => `<option value="${esc(id)}">${esc(rows.find((r) => r.id === id).name)}</option>`).join('');
    $('#ti-send').textContent = chosen.length === 1 ? 'Enviar a 1 entidad' : `Enviar a ${chosen.length} entidades`;
    $('#ti-head').textContent = '';
    $('#ti-frame').srcdoc = '';
    dialog.showModal();
    preview();
  });
  $('#ti-who').addEventListener('change', preview);
  dialog.addEventListener('click', (ev) => { if (ev.target.dataset.ti === 'close') dialog.close(); });

  const RESULT = {
    failed: 'no ha salido', unknown: 'el servicio de correo no ha respondido y no sabemos si salió', no_email: 'no tiene correo',
    already_sent: 'ya se le había escrito', answered: 'ya respondió o está oculta'
  };
  $('#ti-send').addEventListener('click', async () => {
    const n = chosen.length;
    if (!confirm(`¿Enviar ahora ${n === 1 ? 'este correo' : `estos ${n} correos`}? No se puede deshacer.`)) return;
    $('#ti-send').disabled = true;
    flash($('#ti-send-msg'), 'Enviando…');
    try {
      const { results } = await call({ action: 'send', ids: chosen });
      const bad = Object.entries(results).filter(([, r]) => r !== 'sent')
        .map(([id, r]) => `${rows.find((x) => x.id === id)?.name}: ${RESULT[r] || r}.`);
      dialog.close();
      flash($('#ti-msg'), `Correos enviados: ${n - bad.length}. ${bad.join(' ')}`, bad.length ? 'err' : 'ok');
      await load();
    } catch (err) {
      flash($('#ti-send-msg'), err.message, 'err');
      $('#ti-send').disabled = false;
    }
  });

  return { load, loadClaims, openShare, aboutReturn, sendBack };
}

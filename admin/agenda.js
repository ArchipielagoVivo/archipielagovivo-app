/*
 * ARCHIPIÉLAGO VIVO · PANEL · AGENDA
 * Revisar las actividades que anuncian las entidades desde mi-ficha/. Aprobar,
 * no publicar o retirar pasa por review_activity(), que comprueba que nadie la
 * haya cambiado entretanto.
 */
import { renderChanges } from '../mi-ficha/changes.js';

const A = window.AVAgenda;

// Los datos de una actividad, en el orden y con los nombres en que se comparan.
const FIELDS = [['title', 'Título'], ['when', 'Cuándo'], ['mode', 'Modalidad'], ['place', 'Lugar'], ['point', 'Punto en el mapa'], ['join_url', 'Videoconferencia'],
  ['cost', 'Coste'], ['topic', 'Tema'], ['url', 'Página web del evento'], ['contact', 'Contacto público'], ['description', 'Descripción']].map(([key, label]) => ({ key, label }));

export function initAgenda({ sb, cfg, esc, flash, bucket, open }) {
  const $ = (s) => document.querySelector(s);
  const box = $('#ag-list');
  const msg = $('#ag-msg');
  const files = sb.storage.from(bucket);
  const imageUrl = (img) => files.getPublicUrl(img).data.publicUrl;
  let rows = [];
  $('#ag-min').textContent = cfg.agenda?.menuFrom ?? '';

  const last = (a) => a.ends_on || a.starts_on;
  const toReview = (a) => last(a.proposed ? { ...a, ...a.proposed } : a) >= A.today() && (a.status === 'pending' || a.proposed);
  const FILTERS = {
    pending: toReview,
    upcoming: (a) => a.status === 'published' && last(a) >= A.today(),
    rejected: (a) => a.status === 'rejected' && last(a) >= A.today(),
    past: (a) => last(a) < A.today() && !toReview(a)
  };

  const values = (a) => ({
    title: a.title, when: A.when(a), mode: A.MODES[a.mode], place: [a.address, a.location && A.town(a)].filter(Boolean).join(', '),
    point: a.mode !== 'online' && typeof a.lat === 'number' ? A.mapUrl(a) : '',
    join_url: a.mode === 'in_person' ? '' : a.join_url || 'Se da al apuntarse', contact: a.contact, cost: A.cost(a), topic: a.topic, url: a.url, description: a.description
  });
  const changesOf = (a) => {
    const before = values(a), after = values(a.proposed);
    const out = {};
    for (const { key } of FIELDS) if ((before[key] || '') !== (after[key] || '')) out['data.' + key] = { from: before[key], to: after[key] };
    if ((a.img || '') !== (a.proposed.img || '')) out.img = { from: a.img, to: a.proposed.img };
    return out;
  };

  const linked = (v) => (/^https?:\/\//i.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer">${esc(v)}</a>` : esc(v));
  function facts(a) {
    const v = values(a);
    return `<div class="ag-facts">${a.img ? `<a href="${esc(imageUrl(a.img))}" target="_blank" rel="noopener"><img src="${esc(imageUrl(a.img))}" alt="Imagen de la actividad" loading="lazy"></a>` : ''}
      <dl>${FIELDS.filter((f) => f.key !== 'title' && v[f.key]).map((f) => `<div><dt>${esc(f.label)}</dt><dd>${linked(v[f.key])}</dd></div>`).join('')}</dl></div>`;
  }

  function article(a) {
    const review = toReview(a);
    const badge = a.proposed ? '<span class="badge b-changes">Cambios por revisar</span>'
      : { pending: '<span class="badge b-pending">Por revisar</span>', published: '<span class="badge b-verified">En la agenda</span>', rejected: '<span class="badge b-rejected">No publicada</span>' }[a.status];
    // Aprobada, pero su ficha ya no cumple: no sale.
    const it = a.items || {};
    const off = a.status !== 'rejected' && (it.status !== 'active' || it.verification_status !== 'verified');
    return `<article class="ann" data-id="${a.id}">
      <header><strong>${esc(a.title)}</strong>${a.cancelled ? '<span class="badge b-rejected">Cancelada</span>' : ''}${badge}</header>
      <div>Organiza <button type="button" class="linklike" data-act="open">${esc(it.name || a.item_id)}</button></div>
      ${off ? '<p class="msg err">La ficha no está verificada o no se ve en el mapa, así que esta actividad no sale en la agenda.</p>' : ''}
      ${a.proposed ? `<p class="hint">En la agenda se sigue viendo la versión anterior.</p>${renderChanges(changesOf(a), { fields: FIELDS, imageUrl })}` : facts(a)}
      ${a.review_note ? `<p class="hint">Nota enviada: ${esc(a.review_note)}</p>` : ''}
      ${last(a) < A.today() && !review ? '' : `<label>Nota para la entidad (opcional) <input data-f="note" maxlength="500"></label>
      <div class="row">
        ${review || a.status === 'rejected' ? `<button type="button" class="primary" data-act="approve">${a.proposed ? 'Aprobar los cambios' : 'Aprobar y publicar'}</button>` : ''}
        ${a.status === 'rejected' ? '' : `<button type="button" class="danger" data-act="reject">${a.proposed ? 'No aprobar los cambios' : a.status === 'published' ? 'Retirar de la agenda' : 'No publicar'}</button>`}
      </div>`}
    </article>`;
  }

  function render() {
    const f = $('#ag-filter').value;
    const list = rows.filter(FILTERS[f]);
    if (f === 'past') list.reverse();
    box.innerHTML = list.map(article).join('') || `<p class="empty">${f === 'pending' ? 'No hay actividades por revisar.' : 'Ninguna.'}</p>`;
  }

  async function read() {
    const { data, error } = await sb.from('activities').select('*, locations(label), items(name, status, verification_status)').order('starts_on').order('id');
    if (error) return error;
    rows = data.map((a) => ({ ...a, location: a.locations?.label || null }));
    $('#ad-n-agenda').textContent = rows.filter(toReview).length || '';
    return null;
  }
  async function load() {
    flash(msg, '');
    const error = await read();
    if (error) box.innerHTML = `<p class="empty">No se han podido cargar las actividades (${esc(error.message)}).</p>`;
    else render();
  }

  $('#ag-filter').addEventListener('change', render);
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-act]');
    if (!b) return;
    const card = b.closest('article');
    const a = rows.find((x) => x.id === Number(card.dataset.id));
    if (b.dataset.act === 'open') { open(a.item_id); return; }
    const approve = b.dataset.act === 'approve';
    card.querySelectorAll('.row button').forEach((x) => { x.disabled = true; });
    const { error } = await sb.rpc('review_activity', {
      p_id: a.id, p_approve: approve, p_updated_at: a.updated_at, p_note: card.querySelector('[data-f="note"]').value.trim() || null
    });
    if (error) {
      card.querySelectorAll('.row button').forEach((x) => { x.disabled = false; });
      flash(msg, error.message, 'err');
      msg.scrollIntoView({ block: 'center' });
      return;
    }
    // La imagen que ya no usa ninguna versión.
    if (a.proposed && a.img !== a.proposed.img) {
      const unused = approve ? a.img : a.proposed.img;
      if (unused) await files.remove([unused]);
    }
    await load();
    flash(msg, approve ? `«${(a.proposed || a).title}» está en la agenda.`
      : a.proposed ? `Los cambios de «${a.title}» no se publican. Sigue la versión anterior.` : `«${a.title}» no sale en la agenda.`, 'ok');
  });

  return { load, count: read };
}

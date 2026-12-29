/*
 * ARCHIPIÉLAGO VIVO · PANEL · AGENDA
 * Las actividades salen sin aprobación previa. Aquí el equipo las cambia, las
 * cancela, las oculta o las borra: team_activity() comprueba quién es y que
 * nadie la haya cambiado entretanto.
 */
import { initActivityForm } from '../agenda/formulario.js';

const A = window.AVAgenda;

const FIELDS = [['when', 'Cuándo'], ['mode', 'Modalidad'], ['place', 'Lugar'], ['point', 'Punto en el mapa'], ['join_url', 'Videoconferencia'],
  ['cost', 'Coste'], ['kind', 'Tipo'], ['topic', 'Tema'], ['url', 'Página web del evento'], ['contact', 'Contacto público'], ['description', 'Descripción']];
const DONE = {
  save: 'ya se ve con los cambios.', hide: 'ya no sale en la agenda.', show: 'vuelve a estar en la agenda.',
  cancel: 'sale como cancelada.', resume: 'ya no sale como cancelada.', delete: 'se ha borrado.'
};

export function initAgenda({ sb, cfg, esc, flash, bucket, open }) {
  const $ = (s) => document.querySelector(s);
  const box = $('#ag-list');
  const formBox = $('#ag-form');
  const msg = $('#ag-msg');
  const files = sb.storage.from(bucket);
  const imageUrl = (img) => files.getPublicUrl(img).data.publicUrl;
  const editor = initActivityForm({ sb, cfg, esc });
  let rows = [];

  const isPast = (a) => A.lastDay(a) < A.today();
  const FILTERS = {
    recent: (a) => a.status === 'published',
    upcoming: (a) => a.status === 'published' && !isPast(a),
    hidden: (a) => a.status === 'hidden',
    past: (a) => a.status === 'published' && isPast(a)
  };

  const linked = (v) => (/^https?:\/\//i.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer">${esc(v)}</a>` : esc(v));
  function facts(a) {
    const v = {
      when: A.when(a), mode: A.MODES[a.mode], place: [a.address, a.location && A.town(a)].filter(Boolean).join(', '),
      point: a.mode !== 'online' && typeof a.lat === 'number' ? A.mapUrl(a) : '',
      join_url: { later: 'El enlace se da al apuntarse', public: a.join_url }[a.call_link], contact: a.contact, cost: A.cost(a),
      kind: a.kind, topic: a.topic, url: a.url, description: a.description
    };
    return `<div class="ag-facts">${a.img ? `<a href="${esc(imageUrl(a.img))}" target="_blank" rel="noopener"><img src="${esc(imageUrl(a.img))}" alt="Imagen de la actividad" loading="lazy"></a>` : ''}
      <dl>${FIELDS.filter(([k]) => v[k]).map(([k, label]) => `<div><dt>${esc(label)}</dt><dd>${linked(v[k])}</dd></div>`).join('')}</dl></div>`;
  }

  function article(a) {
    // Publicada, pero su ficha ya no cumple: no sale.
    const it = a.items || {};
    const off = a.status === 'published' && (it.status !== 'active' || it.verification_status !== 'verified');
    const button = (act, text, cls = '') => `<button type="button"${cls && ` class="${cls}"`} data-act="${act}">${text}</button>`;
    return `<article class="ann" data-id="${a.id}">
      <header><strong>${esc(a.title)}</strong>${a.cancelled ? '<span class="badge b-rejected">Cancelada</span>' : ''}${isPast(a) ? '<span class="badge">Ya pasó</span>' : ''}
        ${a.status === 'hidden' ? '<span class="badge b-rejected">Oculta</span>' : '<span class="badge b-verified">En la agenda</span>'}</header>
      <div>Organiza <button type="button" class="linklike" data-act="open">${esc(it.name || a.item_id)}</button></div>
      ${off ? '<p class="msg err">La ficha no está verificada o no se ve en el mapa, así que esta actividad no sale en la agenda.</p>' : ''}
      ${facts(a)}
      ${a.review_note ? `<p class="hint">Nota enviada: ${esc(a.review_note)}</p>` : ''}
      ${a.status === 'hidden' ? '' : '<label>Nota para la entidad, si la ocultan (opcional) <input data-f="note" maxlength="500"></label>'}
      <div class="row">${button('edit', 'Cambiar', 'primary')}
        ${isPast(a) ? '' : a.cancelled ? button('resume', 'Quitar la cancelación') : button('cancel', 'Marcar como cancelada')}
        ${a.status === 'hidden' ? button('show', 'Volver a publicar') : button('hide', 'Ocultar')}
        ${button('delete', 'Borrar', 'danger')}</div>
    </article>`;
  }

  function render() {
    const f = $('#ag-filter').value;
    let list = rows.filter(FILTERS[f]);
    if (f === 'past') list.reverse();
    if (f === 'recent') list = list.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30);
    box.innerHTML = list.map(article).join('') || '<p class="empty">Ninguna.</p>';
  }
  const showForm = (on) => {
    formBox.hidden = !on;
    box.hidden = $('#view-agenda .toolbar').hidden = on;
    if (!on) formBox.replaceChildren();
  };

  async function load() {
    flash(msg, '');
    showForm(false);
    const { data, error } = await sb.from('activities').select('*, locations(label), items(name, status, verification_status)').order('starts_on').order('id');
    if (error) { box.innerHTML = `<p class="empty">No se han podido cargar las actividades (${esc(error.message)}).</p>`; return; }
    rows = data.map((a) => ({ ...a, location: a.locations?.label || null, starts_at: A.time(a.starts_at), ends_at: A.time(a.ends_at) }));
    render();
  }

  const act = (a, action, more = {}) => sb.rpc('team_activity', { p_id: a.id, p_updated_at: a.updated_at, p_action: action, ...more });
  const done = async (a, action) => { await load(); flash(msg, `«${a.title}» ${DONE[action]}`, 'ok'); };

  $('#ag-filter').addEventListener('change', render);
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-act]');
    if (!b) return;
    const card = b.closest('article');
    const a = rows.find((x) => x.id === Number(card.dataset.id));
    const action = b.dataset.act;
    if (action === 'open') { open(a.item_id); return; }
    if (action === 'edit') {
      flash(msg, '');
      showForm(true);
      editor.open({
        view: formBox, item: { id: a.item_id }, a, team: true,
        bar: `<p class="hint">De ${esc(a.items?.name || a.item_id)}. Los cambios se ven al momento.</p>`,
        save: (payload) => act(a, 'save', { payload }),
        onSaved: () => done(a, 'save'),
        onBack: () => showForm(false),
        onFail: (text) => { showForm(false); flash(msg, text, 'err'); }
      });
      return;
    }
    if (action === 'delete' && !confirm(`¿Borrar «${a.title}»? No se puede deshacer. Para que solo deje de verse, usen «Ocultar».`)) return;
    card.querySelectorAll('.row button').forEach((x) => { x.disabled = true; });
    const { error } = await act(a, action, action === 'hide' ? { p_note: card.querySelector('[data-f="note"]').value.trim() || null } : {});
    if (error) {
      card.querySelectorAll('.row button').forEach((x) => { x.disabled = false; });
      flash(msg, error.message, 'err');
      msg.scrollIntoView({ block: 'center' });
      return;
    }
    if (action === 'delete') await editor.removeImages([a.img]);
    await done(a, action);
  });

  return { load };
}

/*
 * ARCHIPIÉLAGO VIVO · PANEL · AGENDA
 * Las actividades salen sin aprobación previa. Aquí el equipo (también el rol
 * «agenda») crea las de una entidad verificada o las de quien no está en el
 * mapa, las cambia, las cancela o aplaza, las oculta o las borra. Quién puede lo deciden team_agenda(),
 * team_add_activity() y team_activity().
 * Los carteles que alguien pone en el grupo de Telegram esperan aquí hasta que
 * el equipo los publica o los descarta (team_agenda_tips()).
 */
import { initActivityForm } from '../agenda/formulario.js';
import { clearNotice, setNotice } from '../agenda/aviso.js';
import { afterSave, feedbackHtml, followInfo, followersText, sendNews } from '../agenda/novedades.js';

const A = window.AVAgenda;

const FIELDS = [['when', 'Cuándo'], ['mode', 'Modalidad'], ['place', 'Lugar'], ['point', 'Punto en el mapa'], ['join_url', 'Videoconferencia'],
  ['cost', 'Coste'], ['kind', 'Tipo'], ['topic', 'Tema'], ['url', 'Información o inscripción'], ['contact', 'Contacto público'], ['description', 'Descripción']];
const DONE = {
  save: 'ya se ve con los cambios.', hide: 'ya no sale en la agenda.', show: 'vuelve a estar en la agenda.',
  delete: 'se ha borrado.'
};

export function initAgenda({ sb, cfg, esc, flash, bucket, canOpen, open }) {
  const $ = (s) => document.querySelector(s);
  const box = $('#ag-list');
  const formBox = $('#ag-form');
  const msg = $('#ag-msg');
  const files = sb.storage.from(bucket);
  const imageUrl = (img) => files.getPublicUrl(img).data.publicUrl;
  const editor = initActivityForm({ sb, cfg, esc });
  let rows = [];
  let organizers = [];
  let follows = new Map();
  let tips = [];
  const pictures = new Map();   // cartel del grupo → Blob
  const followers = (a) => follows.get(a.id)?.followers ?? 0;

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
    const off = a.status === 'published' && !a.shown;
    const button = (act, text, cls = '') => `<button type="button"${cls && ` class="${cls}"`} data-act="${act}">${text}</button>`;
    const who = esc(a.item_name || 'una ficha que ya no se ve en el mapa');
    return `<article class="ann" data-id="${a.id}">
      <header><strong>${esc(a.title)}</strong>${A.notice(a) ? `<span class="badge b-rejected">${A.NOTICES[A.notice(a)]}</span>` : ''}${isPast(a) ? '<span class="badge">Ya pasó</span>' : ''}
        ${a.status === 'hidden' ? '<span class="badge b-rejected">Oculta</span>' : '<span class="badge b-verified">En la agenda</span>'}</header>
      <div>Organiza ${canOpen() && a.item_id ? `<button type="button" class="linklike" data-act="open">${who}</button>` : who}${a.item_id ? '' : ' (no está en el mapa)'}</div>
      ${a.by_team ? `<p class="hint">Creado desde el panel${a.mine ? ' por ti' : a.creator ? ` por ${esc(a.creator)}` : ''}</p>` : ''}
      ${off ? '<p class="msg err">La ficha no está verificada o no se ve en el mapa, así que esta actividad no sale en la agenda.</p>' : ''}
      ${facts(a)}
      ${a.notice_text ? `<p class="hint">Motivo del aviso: ${esc(a.notice_text)}</p>` : ''}
      ${followers(a) ? `<p class="hint">${followersText(followers(a))}</p>` : ''}
      ${feedbackHtml(esc, follows.get(a.id))}
      ${a.review_note ? `<p class="hint">Nota enviada: ${esc(a.review_note)}</p>` : ''}
      ${a.status === 'hidden' || !a.item_id ? '' : '<label>Nota para la entidad, si la ocultan (opcional) <input data-f="note" maxlength="500"></label>'}
      <div class="row">${button('edit', 'Cambiar', 'primary')}
        ${button('copy', 'Añadir otra fecha')}
        ${isPast(a) && a.notice !== 'postponed' ? '' : button('notice', a.cancelled ? 'Cambiar el aviso' : 'Cancelar o aplazar') + (a.cancelled ? button('resume', 'Quitar el aviso') : '')}
        ${a.shown && follows.get(a.id)?.open ? button('news', 'Mandar una novedad') : ''}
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
    $('#ag-tips').hidden = on || !tips.length;
    if (!on) formBox.replaceChildren();
  };

  // ---------- Carteles del grupo de Telegram ----------
  async function loadTips() {
    const { data, error } = await sb.rpc('team_agenda_tips');
    tips = error ? [] : data;
    $('#ad-n-agenda').textContent = tips.length || '';
  }
  async function picture(t) {
    if (!pictures.has(t.id)) {
      const { data, error } = await sb.functions.invoke('event-draft', { body: { action: 'tip', id: t.id } });
      if (error) throw new Error('No se ha podido traer el cartel de Telegram. Puede que ya no esté en el grupo.');
      pictures.set(t.id, await (await fetch(data.image)).blob());
    }
    return pictures.get(t.id);
  }
  function renderTips() {
    const el = $('#ag-tips');
    el.hidden = !tips.length || !formBox.hidden;
    el.innerHTML = tips.length ? `<h2>Carteles del grupo de Telegram (${tips.length})</h2>
      <p class="hint">Alguien los ha puesto en el grupo. Al publicar uno, sale en la agenda y, unos 10 minutos después, en el grupo, con «Vía» y quien lo mandó. Entonces se quita el mensaje original. Si lo descartan, el mensaje se queda en el grupo.</p>
      ${tips.map((t) => {
        const d = t.draft || {};
        const same = rows.filter((a) => a.starts_on === d.starts_on);
        return `<article class="ann" data-tip="${t.id}"><header><strong>${esc(d.title)}</strong><span class="badge">Por revisar</span></header>
          <div class="ag-facts"><img alt="Cartel" hidden><dl>
            <div><dt>Cuándo</dt><dd>${esc(A.when({ open_ended: false, ends_on: null, starts_at: null, ends_at: null, ...d }))}</dd></div>
            ${d.organizer ? `<div><dt>Organiza</dt><dd>${esc(d.organizer)}</dd></div>` : ''}
            ${d.address || d.place ? `<div><dt>Lugar</dt><dd>${esc([d.address, d.place].filter(Boolean).join(', '))}</dd></div>` : ''}
            <div><dt>Vía</dt><dd>${esc(t.via || 'Administración del grupo')}</dd></div>
            ${same.length ? `<div><dt>Ese día ya hay</dt><dd>${esc(same.map((a) => a.title).join('; '))}</dd></div>` : ''}</dl></div>
          <div class="row"><button type="button" class="primary" data-tip-act="review">Revisar y publicar</button><button type="button" data-tip-act="drop">Descartar</button></div></article>`;
      }).join('')}` : '';
    for (const t of tips) {
      picture(t).then((blob) => {
        const img = el.querySelector(`[data-tip="${t.id}"] img`);
        if (img) { img.src = URL.createObjectURL(blob); img.hidden = false; }
      }).catch(() => { /* se avisa al revisarlo */ });
    }
  }
  $('#ag-tips').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-tip-act]');
    if (!b) return;
    const t = tips.find((x) => x.id === Number(b.closest('[data-tip]').dataset.tip));
    if (b.dataset.tipAct === 'drop') {
      if (!confirm(`¿Descartar «${t.draft.title}»? El mensaje se queda en el grupo.`)) return;
      b.disabled = true;
      const { error } = await sb.rpc('team_drop_tip', { p_id: t.id });
      await load();
      flash(msg, error ? 'No se ha podido descartar. Vuelvan a probar.' : 'Descartado.', error ? 'err' : 'ok');
      return;
    }
    b.disabled = true;
    let image = null, lost = '';
    try { image = await picture(t); } catch (e) { lost = e.message; }
    b.disabled = false;
    flash(msg, lost, 'err');
    showForm(true);
    editor.open({
      view: formBox, organizers, team: true, draft: t.draft, image,
      bar: `<p class="hint">Vía ${esc(t.via || 'la administración del grupo')}. Revisen los datos antes de publicar.</p>`,
      save: (payload) => sb.rpc('team_publish_tip', { p_id: t.id, payload }),
      onSaved: async () => {
        $('#ag-filter').value = 'recent';
        await load();
        flash(msg, 'Ya está en la agenda. Saldrá en el grupo en unos 10 minutos y después se quitará el mensaje original.', 'ok');
        window.scrollTo({ top: 0 });
      },
      onBack: () => showForm(false),
      onFail: (text) => { showForm(false); flash(msg, text, 'err'); }
    });
  });

  async function load() {
    flash(msg, '');
    showForm(false);
    const [{ data, error }, info] = await Promise.all([sb.rpc('team_agenda'), followInfo(sb), loadTips()]);
    follows = info;
    if (error) { box.innerHTML = `<p class="empty">No se han podido cargar las actividades (${esc(error.message)}).</p>`; return; }
    rows = data.activities;
    organizers = data.organizers;
    render();
    renderTips();
  }

  const act = (a, action, more = {}) => sb.rpc('team_activity', { p_id: a.id, p_updated_at: a.updated_at, p_action: action, ...more });
  const done = async (a, action) => { await load(); flash(msg, `«${a.title}» ${DONE[action]}${action === 'save' ? afterSave(a, rows.find((x) => x.id === a.id), followers(a)) : ''}`, 'ok'); };

  $('#ag-filter').addEventListener('change', render);
  // Nueva, o la misma en otra fecha: conserva lo demás, también el cartel.
  function create(from = null) {
    flash(msg, '');
    showForm(true);
    let title = '';
    editor.open({
      view: formBox, organizers, team: true, a: from, copy: Boolean(from),
      bar: from ? '<p class="hint">Es la misma actividad en otra fecha. Pongan el día y cambien lo que haga falta.</p>' : '',
      save: (payload) => { title = payload.title; return sb.rpc('team_add_activity', { payload }); },
      onSaved: async ({ id }) => {
        $('#ag-filter').value = 'recent';
        await load();
        flash(msg, `«${title}» ya está en la agenda. `, 'ok');
        const again = document.createElement('button');
        again.type = 'button';
        again.textContent = 'Añadir otra fecha';
        again.addEventListener('click', () => create(rows.find((x) => x.id === id)));
        msg.append(again);
        window.scrollTo({ top: 0 });
      },
      onBack: () => showForm(false),
      onFail: (text) => { showForm(false); flash(msg, text, 'err'); }
    });
  }
  $('#ag-new').addEventListener('click', () => create());
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-act]');
    if (!b) return;
    const card = b.closest('article');
    const a = rows.find((x) => x.id === Number(card.dataset.id));
    const action = b.dataset.act;
    if (action === 'open') { open(a.item_id); return; }
    if (action === 'copy') { create(a); return; }
    if (action === 'edit') {
      flash(msg, '');
      showForm(true);
      editor.open({
        view: formBox, item: { id: a.item_id }, a, team: true,
        // Quién organiza solo se cambia en las que creó el equipo.
        organizers: a.by_team ? [...(a.item_id && !organizers.some((o) => o.id === a.item_id) ? [{ id: a.item_id, name: a.item_name || a.item_id }] : []), ...organizers] : null,
        bar: `<p class="hint">De ${esc(a.item_name || 'una ficha que ya no se ve en el mapa')}. Los cambios se ven al momento.</p>`,
        save: (payload) => act(a, 'save', { payload }),
        onSaved: () => done(a, 'save'),
        onBack: () => showForm(false),
        onFail: (text) => { showForm(false); flash(msg, text, 'err'); }
      });
      return;
    }
    if (['notice', 'resume', 'news'].includes(action)) {
      b.disabled = true;
      const todo = { notice: setNotice, resume: clearNotice, news: sendNews }[action];
      const got = await todo({ sb, cfg, esc, a, remove: editor.removeImages, followers: followers(a), info: follows.get(a.id) });
      b.disabled = false;
      if (!got) { b.focus(); return; }
      if (got.error) { flash(msg, got.error, 'err'); msg.scrollIntoView({ block: 'center' }); return; }
      await load();
      flash(msg, `«${a.title}» ${got.text}`, 'ok');
      return;
    }
    if (action === 'delete' && !confirm(`¿Borrar «${a.title}»? No se puede deshacer. Para que solo deje de verse, usen «Ocultar».${followers(a) && !isPast(a) ? ` ${followersText(followers(a))} y no recibirán ningún aviso: si ya no se hace, mejor cancélenla.` : ''}`)) return;
    card.querySelectorAll('.row button').forEach((x) => { x.disabled = true; });
    const { error } = await act(a, action, action === 'hide' ? { p_note: card.querySelector('[data-f="note"]')?.value.trim() || null } : {});
    if (error) {
      card.querySelectorAll('.row button').forEach((x) => { x.disabled = false; });
      flash(msg, error.message, 'err');
      msg.scrollIntoView({ block: 'center' });
      return;
    }
    if (action === 'delete') await editor.removeImages([a.img, a.notice_img]);
    await done(a, action);
  });

  return { load, loadTips };
}

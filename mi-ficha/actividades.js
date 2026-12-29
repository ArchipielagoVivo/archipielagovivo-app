/*
 * ARCHIPIÉLAGO VIVO · MI FICHA · ACTIVIDADES PARA LA AGENDA
 * La entidad publica, cambia, cancela o borra sus actividades, y se ve al
 * momento; el equipo puede retocarlas en el panel. Quién puede y qué se admite
 * lo decide la base de datos (my_activities y save_activity), no esta página.
 */
import { initActivityForm } from '../agenda/formulario.js';
import { clearNotice, setNotice } from '../agenda/aviso.js';
import { afterSave, feedbackHtml, followInfo, followersText, sendNews } from '../agenda/novedades.js';

const A = window.AVAgenda;

// Por qué una ficha no puede anunciar (activity_block).
export const BLOCKED = {
  type: 'Las actividades las anuncian las entidades verificadas del mapa. Esta ficha es de una persona.',
  pending: 'Podrás anunciar actividades cuando el equipo verifique esta ficha.',
  hidden: 'Para anunciar actividades, la ficha tiene que verse en el mapa.'
};

export function initActivities({ sb, cfg, esc, view, bar }) {
  const editor = initActivityForm({ sb, cfg, esc });
  let item = null;        // ficha abierta
  let mine = [];          // todas las actividades de quien ha entrado
  let follows = new Map(); // actividad → cuántas personas la siguen y sus novedades
  let blocked = null;     // ficha → motivo, o null si no se ha podido leer

  async function load() {
    const [{ data, error }, info] = await Promise.all([sb.rpc('my_activities'), followInfo(sb)]);
    follows = info;
    blocked = error ? null : data.blocked;
    mine = error ? [] : data.activities;
    return !error;
  }

  // undefined: no se sabe (la agenda aún no está en la base de datos).
  const reason = (id) => (blocked ? blocked[id] ?? null : undefined);
  const followers = (a) => follows.get(a.id)?.followers ?? 0;
  const upcoming = (id) => mine.filter((a) => a.item_id === id && !a.past && a.status === 'published').length;

  // ---------- Lista ----------
  function state(a) {
    if (a.status === 'hidden') return 'Retirada de la agenda por el equipo';
    if (A.notice(a)) return [A.NOTICES[A.notice(a)], a.notice_text].filter(Boolean).join(': ') + (a.notice === 'postponed' ? '. Cuando sepas la fecha nueva, ponla en «Cambiar»' : '');
    return a.past ? 'Ya pasó. Sigue en el calendario de la agenda' : 'En la agenda';
  }
  function row(a) {
    const button = (act, text, cls = '') => `<button type="button" class="av-link-button${cls}" data-actividad="${act}" data-id="${a.id}">${text}</button>`;
    return `<li class="mf-card mf-activity"><h3>${esc(a.title)}</h3>
      <p><strong>${esc(A.when(a))}</strong><br>${esc(A.where(a))}</p>
      <p class="mf-state">${esc(state(a))}</p>
      ${followers(a) ? `<p>${followersText(followers(a))}</p>` : ''}
      ${feedbackHtml(esc, follows.get(a.id))}
      ${a.review_note ? `<p>Nota del equipo: ${esc(a.review_note)}</p>` : ''}
      <p class="mf-actions">${button('editar', 'Cambiar')}
        ${button('repetir', 'Copiar en otra fecha')}
        ${a.status === 'published' && follows.get(a.id)?.open ? button('novedad', 'Mandar una novedad') : ''}
        ${a.status === 'published' && !a.past ? button('avisar', a.cancelled ? 'Cambiar el aviso' : 'Cancelar o aplazar') + (a.cancelled ? button('reanudar', 'Quitar el aviso') : '') : ''}
        ${a.status === 'published' ? `<a href="/agenda.html#actividad-${a.id}">Ver en la agenda</a>` : ''}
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
        : '<div class="mf-card"><p>No hay actividades por venir. Las que añadas salen en la agenda al momento.</p></div>'}
      ${past.length ? `<details class="mf-past"><summary>Ya pasadas (${past.length})</summary><ul class="mf-list">${past.map(row).join('')}</ul></details>` : ''}`;
    if (message) document.getElementById('mf-saved').focus();
  }

  // ---------- Formulario ----------
  const form = (a = null, copy = false, at = null) => editor.open({
    view, bar: bar(item, true), item, a, copy, at,
    save: (payload) => sb.rpc('save_activity', { p_item: item.id, p_id: a && !copy ? a.id : null, payload }),
    onSaved: async (data) => {
      await load();
      list(data.status === 'hidden' ? 'Guardado. El equipo la ha retirado, así que no se ve en la agenda.'
        : a && !copy ? 'Guardado. Ya se ve así en la agenda.' + afterSave(a, mine.find((x) => x.id === a.id), followers(a)) : 'Publicada. Ya se ve en la agenda.');
      window.scrollTo({ top: 0 });
    },
    onBack: () => list(),
    onFail: (text) => list(text)
  });

  view.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-actividad]');
    if (!b) return;
    const act = b.dataset.actividad;
    const a = mine.find((x) => x.id === Number(b.dataset.id));
    if (act === 'nueva') form();
    else if (act === 'editar') form(a);
    else if (act === 'repetir') form(a, true);
    else if (act === 'avisar' || act === 'reanudar' || act === 'novedad') {
      b.disabled = true;
      const todo = { avisar: setNotice, reanudar: clearNotice, novedad: sendNews }[act];
      const got = await todo({ sb, cfg, esc, a, remove: editor.removeImages, followers: followers(a), info: follows.get(a.id) });
      b.disabled = false;
      if (!got) { b.focus(); return; }
      await load();
      list(got.error || `«${a.title}» ${got.text}`);
    } else {
      if (!confirm(`¿Borrar «${a.title}»? No se puede deshacer.${followers(a) && !a.past ? ` ${followersText(followers(a))} y no recibirán ningún aviso: si ya no se hace, mejor cancélala.` : ''}`)) return;
      b.disabled = true;
      const { data, error } = await sb.rpc('delete_activity', { p_id: a.id });
      if (!error && data) await editor.removeImages([a.img, a.notice_img]);
      await load();
      list(error || !data ? 'No se ha podido hacer. Vuelve a probar.' : 'Borrada.');
    }
  });

  return { load, reason, upcoming, open: (it, at = null) => { item = it; if (at) form(null, false, at); else list(); } };
}

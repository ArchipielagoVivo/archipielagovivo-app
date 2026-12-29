/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Mandar novedades a quienes siguen una actividad
 * Lo usan mi-ficha/ y el panel. Se ve cuántas personas la siguen, no
 * quiénes son. Quién puede lo decide la base de datos (add_activity_update).
 */
const A = window.AVAgenda;
const people = (n) => (n === 1 ? '1 persona' : `${n} personas`);
export const followersText = (n) => (n === 1 ? 'La sigue 1 persona' : `La siguen ${n} personas`);
export const mailNote = (n) => (n === 1 ? 'La persona que la sigue recibirá un aviso.' : `Las ${n} personas que la siguen recibirán un aviso.`);

/** id → { followers, updates }. Si falla, vacío: lo demás funciona igual. */
export async function followInfo(sb) {
  const { data, error } = await sb.rpc('activity_follow_info');
  return new Map(error ? [] : data.map((r) => [r.id, r]));
}

/** Qué tal fue, según quienes la seguían. Es privado. */
export function feedbackHtml(esc, info) {
  const b = info?.feedback;
  if (!b) return '';
  const went = [b.yes && (b.yes === 1 ? '1 persona dice que fue' : `${b.yes} personas dicen que fueron`), b.no && (b.no === 1 ? '1 no pudo ir' : `${b.no} no pudieron ir`)].filter(Boolean).join(' y ');
  return `<div class="ac-feedback"><p><strong>Qué tal fue:</strong> ${went}.${b.rated ? ` Nota media: ${String(b.average).replace('.', ',')} de 5 (${b.rated === 1 ? '1 valoración' : `${b.rated} valoraciones`}).` : ''} <small>Solo lo ven quien organiza y el equipo.</small></p>
    ${b.comments.length ? `<details><summary>Comentarios (${b.comments.length})</summary><ul>${b.comments.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></details>` : ''}</div>`;
}

/** El añadido que reciben solo quienes la siguen, igual aquí que al cancelar o aplazar. */
export const extraField = (id) => `<div class="av-field ac-extra"><label for="${id}">Solo para quienes la siguen (opcional)</label>
  <p class="av-help" id="${id}-help">Por ejemplo, un teléfono o el enlace a un grupo. No sale en la web ni en el grupo de Telegram, pero cualquiera puede seguir la actividad y recibirlo.</p>
  <textarea id="${id}" rows="3" maxlength="1000" aria-describedby="${id}-help"></textarea></div>`;

/** Tras guardar: si cambió algo importante, recuerda que se puede contar. */
export function afterSave(before, after, n) {
  if (!n || !after || after.status !== 'published') return '';
  if (before.notice === 'postponed' && !after.notice) return ` ${mailNote(n)}`;
  return A.when(before) !== A.when(after) || A.where(before) !== A.where(after) || (before.join_url || '') !== (after.join_url || '')
    ? ` ${followersText(n)}: el cambio se puede contar con «Mandar una novedad».` : '';
}

// → { text } con lo que se ha hecho, { error } o null si no se ha hecho nada.
export function sendNews({ sb, esc, a, info }) {
  const n = info?.followers ?? 0;
  const old = info?.updates ?? [];
  const day = new Intl.DateTimeFormat('es', { timeZone: A.zone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'ac-notice';
    d.setAttribute('aria-labelledby', 'ac-news-title');
    d.innerHTML = `<form><h2 id="ac-news-title" tabindex="-1">Mandar una novedad</h2>
      <p>«${esc(a.title)}», ${esc(A.when(a))}. ${n ? mailNote(n) : 'Todavía no la sigue nadie: la novedad saldrá solo en la agenda.'}</p>
      <div class="av-field"><label for="ac-news-body">Novedad, para todo el mundo</label>
        <p class="av-help" id="ac-news-help">Sale en la agenda${n ? ', y la reciben quienes la siguen' : ''}.</p>
        <textarea id="ac-news-body" rows="4" maxlength="1000" required aria-describedby="ac-news-help"></textarea></div>
      ${n ? extraField('ac-news-extra') : ''}
      <p class="av-form-error" role="alert"></p>
      <div class="av-nav"><button type="button" class="button button-secondary" data-no>Volver</button>
        <button type="submit" class="button button-primary">${n ? `Publicar y enviar a ${people(n)}` : 'Publicar'}</button></div>
      ${old.length ? `<div class="ac-old"><h3>Anteriores</h3><ul>${old.map((u) => `<li><p><strong>${esc(day.format(new Date(u.created_at)))}</strong> · ${!u.sent ? (Date.now() - Date.parse(u.created_at) > 2 * 86400000 ? 'no se pudo enviar' : 'enviándose') : u.recipients ? `enviada a ${people(u.recipients)}` : 'nadie la seguía'}</p>
        <p class="ac-old-text">${esc(u.body)}</p>${u.extra ? `<p class="ac-old-text"><em>Solo para quienes la siguen:</em> ${esc(u.extra)}</p>` : ''}
        <button type="button" class="av-link-button" data-drop="${u.id}">Quitar de la agenda</button></li>`).join('')}</ul></div>` : ''}</form>`;
    const f = d.querySelector('form');
    const send = f.querySelector('[type=submit]');
    const fail = (text) => { d.querySelector('.av-form-error').textContent = text; };
    let result = null;
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      send.disabled = true;
      fail('');
      const { data, error } = await sb.rpc('add_activity_update', { p_id: a.id, p_body: d.querySelector('#ac-news-body').value, p_extra: d.querySelector('#ac-news-extra')?.value || null });
      send.disabled = false;
      if (error) { fail(error.message); return; }
      result = { text: data ? `lleva la novedad, y la recibe${data === 1 ? '' : 'n'} ${people(data)}.` : 'lleva la novedad.' };
      d.close();
    });
    d.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button');
      if (b && 'no' in b.dataset) d.close();
      if (!b?.dataset.drop || !confirm('¿Quitar esta novedad de la agenda? Los mensajes que ya salieron no se pueden recoger.')) return;
      b.disabled = true;
      const { data, error } = await sb.rpc('delete_activity_update', { p_id: Number(b.dataset.drop) });
      if (error || !data) { b.disabled = false; fail('No se ha podido hacer. Vuelve a probar.'); return; }
      result = { text: 'ya no lleva esa novedad.' };
      d.close();
    });
    d.addEventListener('close', () => { resolve(result); d.remove(); });
    document.body.append(d);
    d.showModal();
    d.querySelector('h2').focus();
  });
}

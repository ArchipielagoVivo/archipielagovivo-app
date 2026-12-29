/*
 * ARCHIPIÉLAGO VIVO · PANEL · ENCUESTA
 * Respuestas de inscripcion/encuesta.js, separadas en altas y modificaciones.
 * La tabla form_feedback solo la lee el equipo (RLS); quitar, administración.
 */
const LIMIT = 1000; // lo que devuelve la API de una vez
const FACES = ['😣 Muy difícil', '😕 Difícil', '😐 Normal', '🙂 Fácil', '😄 Muy fácil']; // ease, de 1 a 5

export function initFormFeedback({ sb, esc, flash, locale, isAdmin }) {
  const box = document.querySelector('#fb-body');
  const msg = document.querySelector('#fb-msg');
  const month = (d) => new Date(d + 'T12:00:00').toLocaleDateString(locale, { month: 'long', year: 'numeric' });

  function block(title, rows) {
    if (!rows.length) return `<div class="card"><h2>${title}</h2><p class="empty">Todavía no hay respuestas.</p></div>`;
    const easy = rows.filter((r) => r.ease >= 4).length;
    const comments = rows.filter((r) => r.comment);
    return `<div class="card"><h2>${title}</h2>
      <p><strong>${rows.length === 1 ? '1 respuesta' : `${rows.length} respuestas`}</strong>. Fácil o muy fácil: ${easy} (${Math.round(easy / rows.length * 100)} %).</p>
      <table class="table"><thead><tr>${FACES.map((f) => `<th>${f}</th>`).join('')}</tr></thead>
        <tbody><tr>${FACES.map((_, i) => `<td>${rows.filter((r) => r.ease === i + 1).length}</td>`).join('')}</tr></tbody></table>
      <h3>Comentarios</h3>
      ${comments.length ? `<ul class="fb-list">${comments.map((r) => `<li><p>${esc(r.comment)}</p>
        <span class="hint">${FACES[r.ease - 1]} · ${esc(month(r.month))}</span>
        ${isAdmin() ? `<button type="button" class="danger" data-remove="${r.id}">Quitar…</button>` : ''}</li>`).join('')}</ul>` : '<p class="hint">Nadie ha dejado comentarios.</p>'}</div>`;
  }

  async function load() {
    flash(msg, '');
    const { data, error } = await sb.from('form_feedback').select('*')
      .order('month', { ascending: false }).order('id', { ascending: false }).limit(LIMIT);
    if (error) { box.replaceChildren(); flash(msg, error.message, 'err'); return; }
    if (data.length === LIMIT) flash(msg, `Se ven las últimas ${LIMIT} respuestas.`);
    box.innerHTML = block('Altas', data.filter((r) => r.kind === 'signup'))
      + block('Modificaciones', data.filter((r) => r.kind === 'edit'));
  }

  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-remove]');
    if (!b || !confirm('¿Quitar esta respuesta? Se borran la valoración y el comentario. No se puede deshacer.')) return;
    b.disabled = true;
    const { error } = await sb.from('form_feedback').delete().eq('id', b.dataset.remove);
    if (error) { b.disabled = false; flash(msg, error.message, 'err'); return; }
    await load();
  });

  return { load };
}

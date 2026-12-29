/*
 * ARCHIPIÉLAGO VIVO · ENCUESTA
 * Pregunta corta y opcional al terminar la inscripción (form.js) o al guardar
 * cambios en mi-ficha/. window.AVEncuesta('signup' | 'edit') devuelve el
 * formulario, o null si ya se contestó en esta visita. Se envía sin la sesión
 * ni el código de la ficha: no se guarda quién contesta.
 */
(() => {
  'use strict';
  const CFG = window.MAPA_CONFIG || {};
  const URL_BASE = String(CFG.supabaseUrl || '').replace(/\/+$/, '');
  const KEY = CFG.supabaseAnonKey || '';
  const QUESTION = { signup: '¿Ha sido fácil hacer la inscripción?', edit: '¿Ha sido fácil cambiar la ficha?' };
  // Se guarda de 1 a 5. Las mismas caras salen en admin/form-feedback.js.
  const FACES = [['😣', 'Muy difícil'], ['😕', 'Difícil'], ['😐', 'Normal'], ['🙂', 'Fácil'], ['😄', 'Muy fácil']];
  const answered = new Set();

  window.AVEncuesta = (kind) => {
    if (!URL_BASE || !KEY || answered.has(kind)) return null;
    const form = document.createElement('form');
    form.className = 'av-encuesta';
    form.innerHTML = `<fieldset>
        <legend>${QUESTION[kind]}</legend>
        <p class="av-help">Es opcional. La respuesta la lee solo el equipo y no se guarda quién la da.</p>
        <div class="av-encuesta-scale">${FACES.map(([face, text], i) =>
          `<label><input type="radio" name="ease" value="${i + 1}" required><span aria-hidden="true">${face}</span><small>${text}</small></label>`).join('')}</div>
      </fieldset>
      <div class="av-field"><label for="av-encuesta-comment">¿Qué ha costado o qué faltaba? (opcional)</label>
        <textarea id="av-encuesta-comment" name="comment" rows="3" maxlength="1000"></textarea></div>
      <button class="button button-secondary">Enviar respuesta</button>
      <p class="av-error" role="alert" hidden></p>`;

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const button = form.querySelector('button');
      const error = form.querySelector('.av-error');
      button.disabled = true;
      error.hidden = true;
      try {
        const res = await fetch(`${URL_BASE}/rest/v1/rpc/submit_form_feedback`, {
          method: 'POST',
          // Como en form.js: las claves antiguas (JWT) van también en Authorization.
          headers: { apikey: KEY, 'Content-Type': 'application/json', ...(/^eyJ/.test(KEY) ? { Authorization: `Bearer ${KEY}` } : {}) },
          body: JSON.stringify({ p_kind: kind, p_ease: Number(form.elements.ease.value), p_comment: form.elements.comment.value })
        });
        if (!res.ok) throw new Error(String(res.status));
        answered.add(kind);
        const thanks = document.createElement('p');
        thanks.tabIndex = -1;
        thanks.textContent = 'Gracias por la respuesta.';
        form.replaceChildren(thanks);
        thanks.focus();
      } catch {
        button.disabled = false;
        error.textContent = 'No se ha podido enviar la respuesta. La ficha sí está guardada.';
        error.hidden = false;
      }
    });
    return form;
  };
})();

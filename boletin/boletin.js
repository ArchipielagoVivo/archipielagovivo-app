/*
 * ARCHIPIÉLAGO VIVO · ALTA AL BOLETÍN
 * Pide el correo y, al volver desde el enlace de confirmación (#t=…), pide
 * pulsar un botón: abrir el enlace no confirma nada por sí solo, porque
 * algunos programas de correo abren los enlaces para revisarlos.
 */
(function () {
  const cfg = window.MAPA_CONFIG || {};
  const view = document.getElementById('bl-view');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  if (cfg.theme?.primary) document.documentElement.style.setProperty('--color-primary-dark', cfg.theme.primary);

  async function call(body) {
    let res;
    try {
      res = await fetch(cfg.supabaseUrl.replace(/\/+$/, '') + '/functions/v1/newsletter', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
      });
    } catch { throw new Error('No hay conexión. Prueba otra vez.'); }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'No ha funcionado. Prueba otra vez dentro de un rato.');
  }

  // Envía el formulario y enseña el resultado o el error.
  function onSubmit(send, done) {
    view.querySelector('form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const button = ev.target.querySelector('button');
      const msg = ev.target.querySelector('.mf-msg');
      button.disabled = true;
      msg.textContent = 'Un momento…';
      msg.className = 'mf-msg';
      try {
        await send(ev.target);
        view.innerHTML = done(ev.target);
      } catch (err) {
        button.disabled = false;
        msg.className = 'mf-msg err';
        msg.textContent = err.message;
      }
    });
  }

  function showSignup() {
    view.innerHTML = `<form class="mf-card mf-login">
      <label for="bl-email">Tu correo</label>
      <input id="bl-email" type="email" name="email" required maxlength="254" autocomplete="email">
      <div class="bl-trap" aria-hidden="true"><label>No rellenes esto <input name="website_confirm" tabindex="-1" autocomplete="off"></label></div>
      <p><label style="font-weight:400"><input type="checkbox" required style="width:auto;margin:0 .5rem 0 0">Quiero recibir por correo las novedades de Archipiélago Vivo.</label></p>
      <p><small>Solo usamos tu correo para esto, y puedes darte de baja desde cualquiera de los envíos.${cfg.privacyUrl ? ` <a href="${esc(cfg.privacyUrl)}">Cómo cuidamos tus datos</a>.` : ''}</small></p>
      <button class="button button-primary">Apuntarme</button>
      <p class="mf-msg" role="status"></p>
    </form>`;
    onSubmit(
      (f) => call({ action: 'subscribe', email: f.elements.email.value.trim(), website_confirm: f.elements.website_confirm.value }),
      (f) => `<div class="mf-card"><h2>Mira tu correo</h2>
        <p>Te hemos mandado un enlace a <strong>${esc(f.elements.email.value.trim())}</strong>. Ábrelo para confirmar y ya está.</p>
        <p>Si no llega en unos minutos, mira en la carpeta de correo no deseado.</p></div>`
    );
  }

  function showConfirm(token) {
    view.innerHTML = `<form class="mf-card mf-login">
      <h2>Un último paso</h2>
      <p>Confirma que quieres recibir por correo las novedades de Archipiélago Vivo.</p>
      <button class="button button-primary">Confirmar</button>
      <p class="mf-msg" role="status"></p>
    </form>`;
    onSubmit(() => call({ action: 'confirm', t: token }), () => {
      history.replaceState(null, '', location.pathname);
      return `<div class="mf-card"><h2>Ya está</h2>
        <p>Recibirás el próximo correo. Gracias por acompañarnos.</p>
        ${cfg.mapUrl ? `<p><a href="${esc(cfg.mapUrl)}">Ver el mapa</a></p>` : ''}</div>`;
    });
  }

  function start() {
    const token = new URLSearchParams(location.hash.slice(1)).get('t');
    if (token) showConfirm(token); else showSignup();
  }
  // «Contacto», en el menú, también cambia el #: no hay que vaciar el formulario.
  window.addEventListener('hashchange', () => { if (location.hash !== '#contacto') start(); });
  start();
})();

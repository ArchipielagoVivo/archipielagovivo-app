/*
 * ARCHIPIÉLAGO VIVO · SUSCRIPCIÓN SIN FICHA
 * Pide el correo y qué se quiere (boletín, comunidad de Telegram o ambos) y, al volver desde el enlace de confirmación (#t=…), pide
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
    return out;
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
        const out = await send(ev.target);
        view.innerHTML = done(ev.target, out);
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
      <fieldset class="bl-options">
        <legend>¿Qué quieres?</legend>
        <label><input type="checkbox" name="purposes" value="newsletter"> <span>Quiero recibir por correo las novedades de Archipiélago Vivo.</span></label>
        <label><input type="checkbox" name="purposes" value="community"> <span>Quiero entrar en la comunidad de Telegram de Archipiélago Vivo.</span></label>
      </fieldset>
      <p><small>Solo usamos tu correo para lo que marques, y no sale en el mapa. Puedes darte de baja del boletín desde cualquiera de los envíos, y salir de la comunidad cuando quieras.${cfg.privacyUrl ? ` <a href="${esc(cfg.privacyUrl)}">Cómo cuidamos tus datos</a>.` : ''}</small></p>
      <button class="button button-primary">Apuntarme</button>
      <p class="mf-msg" role="status"></p>
    </form>`;
    const chosen = () => [...view.querySelectorAll('[name="purposes"]:checked')].map((i) => i.value);
    onSubmit(
      (f) => {
        if (!chosen().length) throw new Error('Marca al menos una opción.');
        return call({ action: 'subscribe', email: f.elements.email.value.trim(), purposes: chosen(), website_confirm: f.elements.website_confirm.value });
      },
      (f) => `<div class="mf-card"><h2>Mira tu correo</h2>
        <p>Te hemos mandado un enlace a <strong>${esc(f.elements.email.value.trim())}</strong>. Ábrelo para confirmar y ya está.</p>
        <p>Si no llega en unos minutos, mira en la carpeta de correo no deseado.</p></div>`
    );
  }

  const WHAT = {
    newsletter: 'Recibir por correo las novedades de Archipiélago Vivo.',
    community: 'Entrar en la comunidad de Telegram de Archipiélago Vivo.'
  };
  const LINKS = {
    group: 'Entrar en el grupo de bienvenida',
    channel: 'Seguir el canal de avisos'
  };

  async function showConfirm(token) {
    view.innerHTML = '<div class="mf-card"><p>Un momento…</p></div>';
    let purposes;
    try {
      ({ purposes } = await call({ action: 'check', t: token }));
    } catch (err) {
      view.innerHTML = `<div class="mf-card"><p class="mf-msg err">${esc(err.message)}</p><p><a href="./">Volver a apuntarme</a></p></div>`;
      return;
    }
    view.innerHTML = `<form class="mf-card mf-login">
      <h2>Un último paso</h2>
      <p>Confirma que quieres:</p>
      <ul>${purposes.map((p) => `<li>${esc(WHAT[p])}</li>`).join('')}</ul>
      <button class="button button-primary">Confirmar</button>
      <p class="mf-msg" role="status"></p>
    </form>`;
    onSubmit(() => call({ action: 'confirm', t: token }), (f, out) => {
      const news = out.purposes.includes('newsletter');
      // Con enlaces de la comunidad se deja el #t: recargar la página los vuelve a dar.
      if (!out.links.length) history.replaceState(null, '', location.pathname);
      const hasGroup = out.links.some((l) => l.kind === 'group');
      return `<div class="mf-card"><h2>Ya está</h2>
        ${news ? '<p>Recibirás el próximo boletín.</p>' : ''}
        ${out.purposes.includes('community') ? `<h3>La comunidad de Telegram</h3>
          ${hasGroup ? '<p>Entra por el grupo de bienvenida; desde ahí se llega a los demás chats. La invitación es privada: no la publiques, por favor.</p>'
            : '<p>Todavía no tenemos listo el enlace del grupo. Hemos apuntado que quieres entrar.</p>'}
          <p class="mf-actions">${out.links.map((l) => `<a class="button${l.kind === 'group' ? ' button-primary' : ''}" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${LINKS[l.kind]}</a>`).join('')}</p>
          ${hasGroup ? '<p><small>Si lo necesitas otra vez, el enlace de nuestro correo te trae aquí durante 7 días.</small></p>' : ''}` : ''}
        <p>Gracias por acompañarnos.</p>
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

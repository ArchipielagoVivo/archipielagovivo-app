/* ARCHIPIÉLAGO VIVO · Botón «Menú» de la cabecera (sitio/menu.html). */
(function () {
  const button = document.querySelector('.menu-toggle');
  const nav = document.getElementById('main-nav');
  const isOpen = function () { return nav.classList.contains('is-open'); };
  const toggle = function (open) {
    nav.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', String(open));
  };

  // «Contacto» baja al pie sin cambiar la dirección: cambiar el # hace que el blog
  // se pinte otra vez y la página vuelva arriba. Sin animación, porque las
  // imágenes que se cargan por el camino moverían el destino.
  const foot = document.getElementById('contacto');
  if (foot) {
    foot.tabIndex = -1;
    document.addEventListener('click', function (ev) {
      if (!ev.target.closest('a[href="#contacto"]')) return;
      ev.preventDefault();
      foot.scrollIntoView({ behavior: 'instant', block: 'start' });
      foot.focus({ preventScroll: true });
    });
  }

  button.addEventListener('click', function () { toggle(!isOpen()); });
  document.addEventListener('click', function (ev) {
    if (isOpen() && !button.contains(ev.target) && (!nav.contains(ev.target) || ev.target.closest('a'))) toggle(false);
  });
  nav.addEventListener('focusout', function (ev) {
    if (isOpen() && ev.relatedTarget && ev.relatedTarget !== button && !nav.contains(ev.relatedTarget)) toggle(false);
  });
  // En captura: en el mapa, Escape cierra el menú y no la ficha que esté abierta.
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape' || !isOpen()) return;
    ev.stopPropagation();
    toggle(false);
    button.focus();
  }, true);

  // La Agenda está oculta si no había actividades al publicar la web. Se mira si
  // ya hay alguna por venir (misma regla que scripts/sitio/agenda.mjs).
  const agenda = document.querySelectorAll('[data-agenda]');
  if (!agenda.length) return;
  const show = function () {
    const cfg = window.MAPA_CONFIG;
    if (!cfg || !cfg.agenda) return;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.agenda.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    fetch(cfg.supabaseUrl + '/rest/v1/public_activities?select=id&cancelled=is.false&ends_on=gte.' + today + '&limit=1', {
      headers: { apikey: cfg.supabaseAnonKey }
    }).then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) {
      if (rows.length) agenda.forEach(function (el) { el.hidden = false; });
    }).catch(function () {});
  };
  if (window.MAPA_CONFIG) { show(); return; }
  const config = document.createElement('script');
  config.src = '/config/site.js';
  config.onload = show;
  document.head.append(config);
})();

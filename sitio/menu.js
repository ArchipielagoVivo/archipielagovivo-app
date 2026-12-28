/* ARCHIPIÉLAGO VIVO · Botón «Menú» de la cabecera (sitio/menu.html). */
(function () {
  const button = document.querySelector('.menu-toggle');
  const nav = document.getElementById('main-nav');
  const isOpen = function () { return nav.classList.contains('is-open'); };
  const toggle = function (open) {
    nav.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', String(open));
  };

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
})();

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
})();

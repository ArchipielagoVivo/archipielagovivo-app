/*
 * ARCHIPIÉLAGO VIVO · PORTADA
 * El toque en el mapa de fondo y cuántas entidades y personas hay en él. Si el
 * recuento no se puede leer, no aparece y el resto de la portada sigue igual.
 */
(function () {
  // Abre el mapa donde se ha tocado. Si el de fondo no ha cargado, vale el enlace.
  const frame = document.querySelector('.hero-map');
  document.querySelector('.hero-map-tap').addEventListener('click', function (ev) {
    const open = frame.contentWindow.openMapAt;
    if (!open) return;
    ev.preventDefault();
    const r = frame.getBoundingClientRect();
    open(ev.clientX - r.left, ev.clientY - r.top);
  });

  const cfg = window.MAPA_CONFIG;
  const box = document.getElementById('contador');
  if (!cfg || !box) return;

  fetch(cfg.supabaseUrl + '/rest/v1/public_items?select=type&lat=not.is.null&lon=not.is.null', {
    headers: { apikey: cfg.supabaseAnonKey }
  }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (rows) {
    [['entidad', 'entidad', 'entidades'], ['persona', 'persona', 'personas']].forEach(function (t) {
      const n = rows.filter(function (row) { return row.type === t[0]; }).length;
      if (!n) return;
      const item = document.createElement('span');
      const number = document.createElement('strong');
      number.textContent = n.toLocaleString(cfg.locale || 'es');
      item.append(number, ' ' + (n === 1 ? t[1] : t[2]));
      box.append(item);
    });
  }).catch(function () {});
})();

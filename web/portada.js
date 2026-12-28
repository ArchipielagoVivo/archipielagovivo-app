/*
 * ARCHIPIÉLAGO VIVO · PORTADA
 * Cuántas entidades y personas hay en el mapa. Si no se puede leer, el
 * contador no aparece y el resto de la portada sigue igual.
 */
(function () {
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

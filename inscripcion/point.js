/**
 * Marcar un punto en un mapa (opcional). El valor, «lat,lon», va en un campo
 * oculto. Leaflet solo se carga cuando el campo llega a verse.
 */
window.AVPoint = (() => {
  'use strict';

  const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet';
  let loading = null;
  function loadLeaflet() {
    loading = loading || new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = LEAFLET + '.css';
      const js = document.createElement('script');
      js.src = LEAFLET + '.js';
      js.onload = () => resolve(window.L);
      js.onerror = () => { loading = null; reject(new Error('No se ha podido cargar el mapa')); };
      document.head.append(css, js);
    });
    return loading;
  }

  /**
   * box       donde se dibuja el mapa
   * input     campo oculto con «lat,lon»; puede traer ya un valor
   * status    texto que dice si hay punto
   * mark      botón «Marcar el centro del mapa»
   * clear     botón «Quitar el punto»
   * radius    metros del círculo que saldrá en el mapa público
   * place     () → fila de `locations` elegida ({ label, level, lat, lon }) o null
   * onChange  (lat, lon) → avisa cuando alguien marca o quita el punto (null, null)
   *
   * Devuelve { set(lat, lon) } para poner el punto desde fuera, sin avisar.
   */
  function connect({ box, input, status, mark, clear, radius, place, onChange = () => {} }) {
    const cfg = (window.MAPA_CONFIG || {}).map || {};
    const label = () => (place() || {}).label || '';
    let map = null;
    let circle = null;
    let lastPlace = label();

    const point = () => (input.value ? input.value.split(',').map(Number) : null);

    function paint() {
      const at = point();
      if (circle) circle.remove();
      circle = at && map
        ? window.L.circle(at, { radius, color: '#0f5c6e', weight: 2.5, fillOpacity: 0.16, interactive: false }).addTo(map)
        : null;
      status.textContent = at ? 'Punto marcado. Para moverlo, basta con tocar otro sitio.' : 'Sin punto marcado.';
      clear.hidden = !at;
    }

    // Encuadra el punto o, si no hay, el lugar elegido.
    function view() {
      const p = place();
      if (point()) map.setView(point(), 14);
      else if (p && typeof p.lat === 'number' && typeof p.lon === 'number') {
        map.setView([p.lat, p.lon], p.level === 'locality' ? 13 : p.level === 'area' ? 10 : 7);
      } else map.setView(cfg.center || [0, 0], cfg.zoom || 3);
    }

    function choose(latlng) {
      // Cuatro decimales son unos 11 m: de sobra para un barrio.
      input.value = latlng ? latlng.lat.toFixed(4) + ',' + latlng.lng.toFixed(4) : '';
      paint();
      onChange(...(point() || [null, null]));
    }

    // Al cambiar de municipio, el punto anterior deja de valer.
    function follow() {
      if (!box.isConnected) {
        document.removeEventListener('change', follow);
        return;
      }
      if (label() === lastPlace) return;
      lastPlace = label();
      if (point()) choose(null);
      if (map) view();
    }

    async function show() {
      try {
        const L = await loadLeaflet();
        if (!map) {
          map = L.map(box, { scrollWheelZoom: false });
          view();
          L.tileLayer(cfg.tiles.url, { maxZoom: cfg.maxZoom || 18, attribution: cfg.tiles.attribution }).addTo(map);
          map.on('click', (e) => choose(e.latlng));
          mark.disabled = false;
          paint();
        }
        map.invalidateSize({ pan: false });
      } catch (err) {
        status.textContent = err.message + '. Se puede seguir sin marcar el punto.';
      }
    }

    mark.disabled = true;
    mark.addEventListener('click', () => choose(map.getCenter()));
    clear.addEventListener('click', () => { choose(null); mark.focus(); });
    document.addEventListener('change', follow);
    new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) show();
    }).observe(box);
    paint();

    return {
      set(lat, lon) {
        const ok = typeof lat === 'number' && typeof lon === 'number' && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        input.value = ok ? lat + ',' + lon : '';
        lastPlace = label();
        paint();
        if (map) view();
      }
    };
  }

  return { connect };
})();

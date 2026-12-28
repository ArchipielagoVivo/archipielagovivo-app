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
   * box      donde se dibuja el mapa
   * input    campo oculto con «lat,lon»
   * status   texto que dice si hay punto
   * mark     botón «Marcar el centro del mapa»
   * clear    botón «Quitar el punto»
   * radius   metros del círculo que saldrá en el mapa público
   * place    () → fila de `locations` elegida ({ label, level, lat, lon }) o null
   */
  function connect({ box, input, status, mark, clear, radius, place }) {
    const cfg = (window.MAPA_CONFIG || {}).map || {};
    let map = null;
    let circle = null;
    let placeLabel = null;   // lugar para el que se colocó el mapa

    function set(latlng) {
      if (circle) circle.remove();
      circle = null;
      // Cuatro decimales son unos 11 m: de sobra para un barrio.
      input.value = latlng ? latlng.lat.toFixed(4) + ',' + latlng.lng.toFixed(4) : '';
      if (latlng) circle = window.L.circle(latlng, { radius, color: '#0f5c6e', weight: 2.5, fillOpacity: 0.16, interactive: false }).addTo(map);
      status.textContent = latlng ? 'Punto marcado. Puedes tocar otro sitio para moverlo.' : 'Sin punto marcado.';
      clear.hidden = !latlng;
    }

    // Al cambiar de municipio, el punto anterior deja de valer.
    function follow() {
      const p = place();
      const label = p ? p.label : '';
      if (label === placeLabel) return;
      placeLabel = label;
      set(null);
      if (p && typeof p.lat === 'number' && typeof p.lon === 'number') {
        map.setView([p.lat, p.lon], p.level === 'locality' ? 13 : p.level === 'area' ? 10 : 7);
      } else {
        map.setView(cfg.center || [0, 0], cfg.zoom || 3);
      }
    }

    async function show() {
      try {
        const L = await loadLeaflet();
        if (!map) {
          map = L.map(box, { scrollWheelZoom: false });
          L.tileLayer(cfg.tiles.url, { maxZoom: cfg.maxZoom || 18, attribution: cfg.tiles.attribution }).addTo(map);
          map.on('click', (e) => set(e.latlng));
          mark.disabled = false;
        }
        map.invalidateSize({ pan: false });
        follow();
      } catch (err) {
        status.textContent = err.message + '. Puedes seguir sin marcar el punto.';
      }
    }

    mark.disabled = true;
    mark.addEventListener('click', () => set(map.getCenter()));
    clear.addEventListener('click', () => { set(null); mark.focus(); });
    document.addEventListener('change', () => { if (map) follow(); });
    new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) show();
    }).observe(box);
  }

  return { connect };
})();

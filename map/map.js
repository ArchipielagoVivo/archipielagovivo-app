/*
 * MAPA VIVO · MAPA PÚBLICO (Leaflet)
 * Lee la vista public_entities de Supabase (o un JSON estático si
 * config.map.dataUrl está definido) y pinta un marcador por entidad.
 */
(function () {
  'use strict';

  const cfg = window.MAPA_CONFIG;
  if (!cfg) {
    document.body.textContent = 'Falta config/instance.js';
    return;
  }

  // ---------- Marca ----------
  document.title = 'Mapa · ' + cfg.name;
  document.getElementById('mv-name').textContent = cfg.name;
  document.getElementById('mv-brand').href = cfg.siteUrl || '#';
  if (cfg.theme && cfg.theme.logo) document.getElementById('mv-logo').src = cfg.theme.logo;
  if (cfg.theme) {
    const root = document.documentElement.style;
    if (cfg.theme.primary) root.setProperty('--mv-primary', cfg.theme.primary);
    if (cfg.theme.accent) root.setProperty('--mv-accent', cfg.theme.accent);
  }

  // ---------- Mapa ----------
  const mapCfg = cfg.map || {};
  const map = L.map('map', { zoomControl: true }).setView(mapCfg.center || [0, 0], mapCfg.zoom || 3);
  L.tileLayer(mapCfg.tiles.url, {
    maxZoom: mapCfg.maxZoom || 18,
    attribution: mapCfg.tiles.attribution
  }).addTo(map);

  const cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 45 });
  map.addLayer(cluster);

  const layerDefs = mapCfg.layers || [];

  // ---------- Utilidades ----------
  const esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  const safeUrl = function (u) {
    if (!u) return null;
    const s = String(u).trim();
    if (/^https?:\/\//i.test(s)) return s;
    if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(s)) return 'https://' + s;
    return null;
  };

  const imageUrl = function (img) {
    if (!img) return null;
    if (/^https?:\/\//i.test(img)) return img;
    return cfg.supabaseUrl + '/storage/v1/object/public/' + (cfg.imagesBucket || 'entity-images') + '/' +
      String(img).split('/').map(encodeURIComponent).join('/');
  };

  // Hash determinista (FNV-1a) → mismo desplazamiento en cada visita.
  const hash = function (str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967295;
  };

  const spread = function (e) {
    const radii = mapCfg.spreadMeters || {};
    const r = (radii[e.location_level] || 0) * Math.sqrt(hash(e.entity_id + ':r'));
    if (!r) return [e.lat, e.lon];
    const a = 2 * Math.PI * hash(e.entity_id + ':a');
    const dLat = (r * Math.cos(a)) / 111320;
    const dLon = (r * Math.sin(a)) / (111320 * Math.cos(e.lat * Math.PI / 180));
    return [e.lat + dLat, e.lon + dLon];
  };

  const SOCIAL = [
    ['url', 'Web'], ['instagram', 'Instagram'], ['facebook', 'Facebook'], ['bsky', 'Bluesky'],
    ['linkedin', 'LinkedIn'], ['github', 'GitHub'], ['mastodon', 'Mastodon'], ['pixelfed', 'Pixelfed'],
    ['telegram', 'Telegram'], ['threads', 'Threads'], ['tiktok', 'TikTok'], ['whatsapp', 'WhatsApp'],
    ['x', 'X'], ['youtube', 'YouTube'], ['video', 'Vídeo']
  ];

  const socialUrl = function (key, value) {
    const v = String(value).trim();
    if (key === 'whatsapp' && /^\+?[\d\s]+$/.test(v)) return 'https://wa.me/' + v.replace(/\D/g, '');
    if (key === 'instagram' && /^@?[\w.]+$/.test(v)) return 'https://instagram.com/' + v.replace(/^@/, '');
    if (key === 'github' && /^@?[\w-]+$/.test(v)) return 'https://github.com/' + v.replace(/^@/, '');
    return safeUrl(v);
  };

  // Ficha: misma estructura que la plantilla de uMap del sistema anterior.
  const section = function (title, items) {
    const body = items.filter(Boolean).join('');
    return body ? '<h4>' + esc(title) + '</h4>' + body : '';
  };
  const row = function (label, value) {
    return value ? '<p><strong>' + esc(label) + ':</strong> ' + esc(value) + '</p>' : '';
  };

  const popupHtml = function (e) {
    const pending = e.verification_status === 'pending';
    const img = imageUrl(e.img);
    const place = e.municipality || e.island;
    const links = SOCIAL.map(function (pair) {
      const u = e[pair[0]] ? socialUrl(pair[0], e[pair[0]]) : null;
      return u ? '<li><a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(pair[1]) + '</a></li>' : '';
    }).join('');
    const email = e.email ? '<li><a href="mailto:' + esc(e.email) + '">Correo</a></li>' : '';
    const phone = e.phone ? '<li><a href="tel:' + esc(String(e.phone).replace(/\s/g, '')) + '">' + esc(e.phone) + '</a></li>' : '';
    const share = location.origin + location.pathname + '?entity=' + encodeURIComponent(e.entity_id);
    const verifiedAt = e.verified_at ? new Date(e.verified_at).toLocaleDateString(cfg.locale || 'es') : '';
    const chip = window.AVPending ? window.AVPending.chipHtml(e) : '';
    return '<div class="mv-popup">' +
      '<h3>' + esc(e.name) + '</h3>' +
      (img ? '<div class="mv-img' + (pending ? ' av-pending-img' : '') + '"><img src="' + esc(img) + '" alt="" loading="lazy"></div>' : '') +
      ([e.format, e.category].some(Boolean) ? '<p class="mv-meta"><em>' + esc([e.format, e.category].filter(Boolean).join(' · ')) + '</em></p>' : '') +
      (place ? '<p class="mv-meta">📍 ' + esc(place) + '</p>' : '') +
      (e.tags ? '<p class="mv-tags">' + esc(e.tags) + '</p>' : '') +
      section('Qué es', [e.description ? '<p>' + esc(e.description) + '</p>' : '', row('Propósito', e.mission)]) +
      section('Qué hace', [row('Actividad', e.activity), row('Público', e.audience), row('Territorio', e.territory), row('Desde', e.founded)]) +
      section('Comunidad', [row('Necesita', e.needs), row('Ofrece', e.offers)]) +
      section('Contacto y enlaces', [(links + email + phone) ? '<ul class="mv-links">' + links + email + phone + '</ul>' : '']) +
      '<h4>Sobre esta ficha</h4>' +
      '<p class="mv-about">ID ' + esc(e.entity_id) + ' · ' +
        (pending ? chip || esc(cfg.pendingLabel || 'Pendiente de verificación') : 'Verificada' + (verifiedAt ? ' el ' + esc(verifiedAt) : '')) + '</p>' +
      '<div class="mv-share"><a href="' + esc(share) + '">Enlace a esta ficha</a></div>' +
      '</div>';
  };

  const markerIcon = function (e) {
    const img = imageUrl(e.img);
    const cls = 'mv-marker' + (img ? '' : ' no-img');
    const style = img ? ' style="background-image:url(\'' + esc(img).replace(/'/g, '%27') + '\')"' : '';
    const initial = img ? '' : esc((e.name || '?').trim().charAt(0).toUpperCase());
    return L.divIcon({
      className: '',
      html: '<div class="' + cls + '"' + style + ' title="' + esc(e.name) + '">' + initial + '</div>',
      iconSize: [40, 40],
      iconAnchor: [20, 20],
      popupAnchor: [0, -20]
    });
  };

  // ---------- Datos ----------
  const loadEntities = function () {
    if (mapCfg.dataUrl) {
      return fetch(mapCfg.dataUrl).then(function (r) { return r.json(); })
        .then(function (d) { return Array.isArray(d) ? d : d.entities; });
    }
    return fetch(cfg.supabaseUrl + '/rest/v1/public_entities?select=*&order=name', {
      headers: { apikey: cfg.supabaseAnonKey, Authorization: 'Bearer ' + cfg.supabaseAnonKey }
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  };

  const all = [];
  const activeLayers = new Set(layerDefs.map(function (l) { return l.slug; }));

  const render = function () {
    const q = (document.getElementById('mv-search').value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    cluster.clearLayers();
    let n = 0;
    all.forEach(function (item) {
      if (layerDefs.length && item.e.layer && !activeLayers.has(item.e.layer)) return;
      if (q && item.text.indexOf(q) === -1) return;
      cluster.addLayer(item.marker);
      n++;
    });
    document.getElementById('mv-count').textContent = n + ' en el mapa';
  };

  // Control de capas (filtro por zona)
  if (layerDefs.length) {
    const LayerFilter = L.Control.extend({
      options: { position: 'topright' },
      onAdd: function () {
        const div = L.DomUtil.create('div', 'leaflet-control-layers leaflet-control-layers-expanded');
        div.innerHTML = layerDefs.map(function (l) {
          return '<label><input type="checkbox" checked data-layer="' + esc(l.slug) + '"> ' + esc(l.label) + '</label>';
        }).join('');
        L.DomEvent.disableClickPropagation(div);
        div.addEventListener('change', function (ev) {
          const slug = ev.target.getAttribute('data-layer');
          if (ev.target.checked) activeLayers.add(slug); else activeLayers.delete(slug);
          render();
        });
        return div;
      }
    });
    map.addControl(new LayerFilter());
  }

  document.getElementById('mv-search').addEventListener('input', render);

  loadEntities().then(function (rows) {
    rows.forEach(function (e) {
      if (typeof e.lat !== 'number' || typeof e.lon !== 'number') return;
      const marker = L.marker(spread(e), { icon: markerIcon(e), title: e.name });
      if (window.AVPending) window.AVPending.decorateMarker(marker, e);
      marker.bindPopup(function () { return popupHtml(e); }, { maxWidth: 300, maxHeight: 420 });
      const text = [e.name, e.category, e.tags, e.description, e.municipality, e.island, e.activity]
        .join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      all.push({ e: e, marker: marker, text: text });
    });
    render();

    const wanted = new URLSearchParams(location.search).get('entity') ||
                   new URLSearchParams(location.search).get('feature');
    if (wanted) {
      const hit = all.find(function (i) { return i.e.entity_id === wanted.toUpperCase(); });
      if (hit) cluster.zoomToShowLayer(hit.marker, function () { hit.marker.openPopup(); });
    }
  }).catch(function (err) {
    const div = document.createElement('div');
    div.className = 'mv-error';
    div.textContent = 'No se pudieron cargar los datos del mapa (' + err.message + ').';
    document.body.appendChild(div);
  });
})();

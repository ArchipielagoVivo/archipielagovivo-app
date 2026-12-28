/*
 * ARCHIPIÉLAGO VIVO · MAPA PÚBLICO (Leaflet)
 * Lee los tipos (item_types) y los elementos publicados (public_items)
 * de Supabase, o un JSON estático si config.map.dataUrl está definido.
 * La ficha de cada elemento se construye con los campos de su tipo.
 */
(function () {
  'use strict';

  const cfg = window.MAPA_CONFIG;
  if (!cfg) {
    document.body.textContent = 'Falta config/site.js';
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
  const fold = function (s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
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
    return cfg.supabaseUrl + '/storage/v1/object/public/' + (cfg.imagesBucket || 'item-images') + '/' +
      String(img).split('/').map(encodeURIComponent).join('/');
  };

  // Hash determinista (FNV-1a): mismo desplazamiento en cada visita.
  const hash = function (str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967295;
  };

  const spread = function (e) {
    const radii = mapCfg.spreadMeters || {};
    const r = (radii[e.location_level] || 0) * Math.sqrt(hash(e.id + ':r'));
    if (!r) return [e.lat, e.lon];
    const a = 2 * Math.PI * hash(e.id + ':a');
    const dLat = (r * Math.cos(a)) / 111320;
    const dLon = (r * Math.sin(a)) / (111320 * Math.cos(e.lat * Math.PI / 180));
    return [e.lat + dLat, e.lon + dLon];
  };

  // Redes: acepta URL completa o @usuario.
  const SOCIAL_BASE = {
    instagram: 'https://instagram.com/', facebook: 'https://facebook.com/', x: 'https://x.com/',
    tiktok: 'https://tiktok.com/@', github: 'https://github.com/', threads: 'https://threads.net/@',
    youtube: 'https://youtube.com/@', telegram: 'https://t.me/', bsky: 'https://bsky.app/profile/',
    linkedin: 'https://linkedin.com/in/'
  };
  const socialUrl = function (key, value) {
    const v = String(value).trim();
    if (key === 'whatsapp' && /^\+?[\d\s]+$/.test(v)) return 'https://wa.me/' + v.replace(/\D/g, '');
    if (/^https?:\/\//i.test(v)) return v;
    if (SOCIAL_BASE[key] && /^@?[\w.-]+$/.test(v)) return SOCIAL_BASE[key] + v.replace(/^@/, '');
    return safeUrl(v);
  };

  // ---------- Valor de un campo según su tipo ----------
  const fieldValue = function (f, v) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return null;
    switch (f.type) {
      case 'url': {
        const u = safeUrl(v);
        return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(String(v).replace(/^https?:\/\//, '')) + '</a>' : esc(v);
      }
      case 'email': return '<a href="mailto:' + esc(v) + '">' + esc(v) + '</a>';
      case 'phone': return '<a href="tel:' + esc(String(v).replace(/\s/g, '')) + '">' + esc(v) + '</a>';
      case 'boolean': return v === true || v === 'true' ? 'Sí' : 'No';
      case 'multiselect': return esc([].concat(v).join(', '));
      case 'date': {
        const d = new Date(v);
        return isNaN(d) ? esc(v) : esc(d.toLocaleDateString(cfg.locale || 'es'));
      }
      default: return esc(v).replace(/\n/g, '<br>');
    }
  };

  // ---------- Ficha ----------
  const types = {};

  const popupHtml = function (e) {
    const t = types[e.type] || { fields: [], label: '' };
    const data = e.data || {};
    const pending = e.verification_status === 'pending';
    const img = imageUrl(e.img);
    const place = [e.locality, e.area].filter(Boolean).join(', ');

    // Agrupa por sección conservando el orden de los campos.
    const sections = [];
    const links = [];
    (t.fields || []).forEach(function (f) {
      const v = data[f.key];
      if (f.type === 'social') {
        const u = v ? socialUrl(f.key, v) : null;
        if (u) links.push('<li><a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(f.label) + '</a></li>');
        return;
      }
      const html = fieldValue(f, v);
      if (!html) return;
      const name = f.section || '';
      let s = sections.find(function (x) { return x.name === name; });
      if (!s) { s = { name: name, rows: [] }; sections.push(s); }
      s.rows.push(f.type === 'textarea' && !f.show_label
        ? '<p>' + html + '</p>'
        : '<p><strong>' + esc(f.label) + ':</strong> ' + html + '</p>');
    });
    if (links.length) {
      let s = sections.find(function (x) { return /contacto|enlaces/i.test(x.name); });
      if (!s) { s = { name: 'Enlaces', rows: [] }; sections.push(s); }
      s.rows.push('<ul class="mv-links">' + links.join('') + '</ul>');
    }

    const share = location.origin + location.pathname + '?id=' + encodeURIComponent(e.id);
    const verifiedAt = e.verified_at ? new Date(e.verified_at).toLocaleDateString(cfg.locale || 'es') : '';
    const chip = window.AVPending ? window.AVPending.chipHtml(e) : '';

    return '<div class="mv-popup">' +
      '<h3>' + esc(e.name) + '</h3>' +
      (img ? '<div class="mv-img' + (pending ? ' av-pending-img' : '') + '"><img src="' + esc(img) + '" alt="" loading="lazy"></div>' : '') +
      '<p class="mv-meta"><em>' + esc((t.icon ? t.icon + ' ' : '') + t.label) + '</em></p>' +
      (place ? '<p class="mv-meta">📍 ' + esc(place) + '</p>' : '') +
      sections.map(function (s) {
        return (s.name ? '<h4>' + esc(s.name) + '</h4>' : '') + s.rows.join('');
      }).join('') +
      '<h4>Sobre esta ficha</h4>' +
      '<p class="mv-about">ID ' + esc(e.id) + ' · ' +
        (pending ? chip || esc(cfg.pendingLabel || 'Pendiente de verificación') : 'Verificada' + (verifiedAt ? ' el ' + esc(verifiedAt) : '')) + '</p>' +
      '<div class="mv-share"><a href="' + esc(share) + '">Enlace a esta ficha</a></div>' +
      '</div>';
  };

  const markerIcon = function (e) {
    const t = types[e.type] || {};
    const img = imageUrl(e.img);
    const cls = 'mv-marker' + (img ? '' : ' no-img');
    const style = (t.color ? 'border-color:' + esc(t.color) + ';' : '') +
      (img ? 'background-image:url(\'' + esc(img).replace(/'/g, '%27') + '\')' : '');
    const inner = img ? '' : esc(t.icon || (e.name || '?').trim().charAt(0).toUpperCase());
    return L.divIcon({
      className: '',
      html: '<div class="' + cls + '" style="' + style + '" title="' + esc(e.name) + '">' + inner + '</div>',
      iconSize: [40, 40],
      iconAnchor: [20, 20],
      popupAnchor: [0, -20]
    });
  };

  // ---------- Datos ----------
  const rest = function (path) {
    return fetch(cfg.supabaseUrl + '/rest/v1/' + path, {
      headers: { apikey: cfg.supabaseAnonKey, ...(/^eyJ/.test(cfg.supabaseAnonKey) ? { Authorization: 'Bearer ' + cfg.supabaseAnonKey } : {}) }
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  };

  const load = function () {
    if (mapCfg.dataUrl) {
      return fetch(mapCfg.dataUrl).then(function (r) { return r.json(); })
        .then(function (d) { return { types: d.types || [], items: d.items || [] }; });
    }
    return Promise.all([
      rest('item_types?select=slug,label,label_plural,icon,color,sort,fields&visibility=eq.public&order=sort'),
      rest('public_items?select=*&order=name')
    ]).then(function (r) { return { types: r[0], items: r[1] }; });
  };

  const all = [];
  const activeLayers = new Set(layerDefs.map(function (l) { return l.slug; }));
  const activeTypes = new Set();

  const render = function () {
    const q = fold(document.getElementById('mv-search').value);
    cluster.clearLayers();
    let n = 0;
    all.forEach(function (item) {
      if (layerDefs.length && item.e.layer && !activeLayers.has(item.e.layer)) return;
      if (activeTypes.size && !activeTypes.has(item.e.type)) return;
      if (q && item.text.indexOf(q) === -1) return;
      cluster.addLayer(item.marker);
      n++;
    });
    document.getElementById('mv-count').textContent = n + ' en el mapa';
  };

  const filterControl = function (title, entries, set) {
    const Ctl = L.Control.extend({
      options: { position: 'topright' },
      onAdd: function () {
        const div = L.DomUtil.create('div', 'leaflet-control-layers leaflet-control-layers-expanded mv-filter');
        div.innerHTML = '<strong>' + esc(title) + '</strong>' + entries.map(function (x) {
          return '<label><input type="checkbox" checked data-v="' + esc(x.value) + '"> ' + x.html + '</label>';
        }).join('');
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        div.addEventListener('change', function (ev) {
          const v = ev.target.getAttribute('data-v');
          if (ev.target.checked) set.add(v); else set.delete(v);
          render();
        });
        return div;
      }
    });
    map.addControl(new Ctl());
  };

  document.getElementById('mv-search').addEventListener('input', render);

  load().then(function (res) {
    res.types.forEach(function (t) { types[t.slug] = t; activeTypes.add(t.slug); });

    if (res.types.length > 1) {
      filterControl('Qué', res.types.map(function (t) {
        return {
          value: t.slug,
          html: '<span class="mv-dot" style="background:' + esc(t.color) + '"></span>' +
            esc((t.icon ? t.icon + ' ' : '') + (t.label_plural || t.label))
        };
      }), activeTypes);
    }
    if (layerDefs.length > 1) {
      filterControl('Dónde', layerDefs.map(function (l) { return { value: l.slug, html: esc(l.label) }; }), activeLayers);
    }

    res.items.forEach(function (e) {
      if (typeof e.lat !== 'number' || typeof e.lon !== 'number') return;
      const marker = L.marker(spread(e), { icon: markerIcon(e), title: e.name });
      if (window.AVPending) window.AVPending.decorateMarker(marker, e);
      marker.bindPopup(function () { return popupHtml(e); }, { maxWidth: 300, maxHeight: 420 });
      const t = types[e.type] || {};
      const values = Object.keys(e.data || {}).map(function (k) { return [].concat(e.data[k]).join(' '); });
      const text = fold([e.name, t.label, e.locality, e.area].concat(values).join(' '));
      all.push({ e: e, marker: marker, text: text });
    });
    render();

    // ?id=… (y los antiguos ?entity= / ?feature=) abren la ficha.
    const params = new URLSearchParams(location.search);
    const wanted = params.get('id') || params.get('item') || params.get('entity') || params.get('feature');
    if (wanted) {
      const hit = all.find(function (i) { return i.e.id === wanted.toUpperCase(); });
      if (hit) cluster.zoomToShowLayer(hit.marker, function () { hit.marker.openPopup(); });
    }
  }).catch(function (err) {
    const div = document.createElement('div');
    div.className = 'mv-error';
    div.textContent = 'No se pudieron cargar los datos del mapa (' + err.message + ').';
    document.body.appendChild(div);
  });
})();

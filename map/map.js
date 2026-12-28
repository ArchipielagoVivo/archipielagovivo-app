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
  const map = L.map('map', { zoomControl: false }).setView(mapCfg.center || [0, 0], mapCfg.zoom || 3);
  L.control.zoom({ position: 'bottomleft', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(map);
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

  // Redes con logo en redes.svg; las demás salen con su nombre.
  const SOCIAL_ICONS = ['instagram', 'facebook', 'bsky', 'linkedin', 'github', 'mastodon', 'pixelfed',
    'telegram', 'threads', 'tiktok', 'whatsapp', 'x', 'youtube'];
  const socialLink = function (f, url) {
    const icon = SOCIAL_ICONS.indexOf(f.key) !== -1;
    const label = esc(f.label);
    return '<li><a href="' + esc(url) + '" target="_blank" rel="noopener"' +
      (icon
        ? ' title="' + label + '" aria-label="' + label + '"><svg aria-hidden="true"><use href="redes.svg#' + f.key + '"></use></svg>'
        : ' class="mv-text">' + label) +
      '</a></li>';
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
      // «6 - Canarias»: el número solo sirve para ordenar las opciones.
      case 'select': return esc(String(v).replace(/^\d+ - /, ''));
      default: return esc(v).replace(/\n/g, '<br>');
    }
  };

  // ---------- Ficha ----------
  const types = {};

  // Los campos que también son filtro salen como botones que llevan al listado.
  const isFilter = function (key) {
    return (mapCfg.filters || []).some(function (f) { return f.key === key; });
  };
  const filterChips = function (key, v) {
    return [].concat(v || []).map(function (o) {
      return '<button type="button" class="mv-chip" data-filter="' + esc(key) + '" data-value="' + esc(o) +
        '" title="Ver todas las fichas con «' + esc(o) + '»">' + esc(o) + '</button>';
    }).join(' ');
  };

  const cardHtml = function (e) {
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
        if (u) links.push(socialLink(f, u));
        return;
      }
      const html = isFilter(f.key) ? filterChips(f.key, v) : fieldValue(f, v);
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
    const day = function (d) { return d ? esc(new Date(d).toLocaleDateString(cfg.locale || 'es')) : ''; };
    const dates = [
      ['Creación', day(e.created_at)],
      ['Primera verificación', pending ? '' : day(e.first_verified_at || e.verified_at)],
      ['Última modificación', day(e.content_updated_at)]
    ].filter(function (d) { return d[1]; });
    const chip = window.AVPending ? window.AVPending.chipHtml(e) : '';

    return '<h2 id="mv-card-title" tabindex="-1">' + esc(e.name) + '</h2>' +
      (img ? '<div class="mv-img' + (pending ? ' av-pending-img' : '') + '"><img src="' + esc(img) + '" alt="" loading="lazy"></div>' : '') +
      '<p class="mv-meta"><em>' + esc((t.icon ? t.icon + ' ' : '') + t.label) + '</em></p>' +
      (place ? '<p class="mv-meta">📍 ' + esc(place) + '</p>' : '') +
      sections.map(function (s) {
        return (s.name ? '<h4>' + esc(s.name) + '</h4>' : '') + s.rows.join('');
      }).join('') +
      '<h4>Sobre esta ficha</h4>' +
      '<p class="mv-about">ID ' + esc(e.id) +
        (pending ? ' · ' + (chip || esc(cfg.pendingLabel || 'Pendiente de verificación')) : '') + '</p>' +
      '<dl class="mv-dates">' + dates.map(function (d) {
        return '<div><dt>' + d[0] + '</dt><dd>' + d[1] + '</dd></div>';
      }).join('') + '</dl>' +
      '<div class="mv-share"><a href="' + esc(share) + '">Enlace a esta ficha</a></div>';
  };

  const small = window.matchMedia('(max-width: 760px)');
  const card = document.getElementById('mv-card');
  const cardBody = document.getElementById('mv-card-body');
  const cardClose = document.getElementById('mv-card-close');
  let selected = null;

  const markSelected = function (marker, on) {
    const node = marker.getElement();
    if (node) node.classList.toggle('mv-selected', on);
  };

  // Margen para que los marcadores no queden debajo de los filtros abiertos.
  const mapPadding = function () {
    const left = filtersBox.hidden || small.matches ? 0 : filtersBox.offsetWidth;
    return { paddingTopLeft: [left + 50, 50], paddingBottomRight: [50, 50] };
  };

  // Recorrido dentro del panel: { item } es una ficha y { filter } un listado.
  let trail = [];

  const backHtml = function () {
    const prev = trail[trail.length - 2];
    if (!prev) return '';
    return '<button type="button" class="mv-back" data-back>← Volver a ' +
      (prev.item ? esc(prev.item.e.name) : 'la lista') + '</button>';
  };

  const listHtml = function () {
    return '<h2 id="mv-card-title" tabindex="-1">' + esc(filterSummary()) + '</h2>' +
      '<p class="mv-meta">' + shown.length + (shown.length === 1 ? ' ficha' : ' fichas') +
      ' · <button type="button" class="mv-link" data-clear>Quitar filtro</button></p>' +
      '<ul class="mv-list">' + shown.map(function (item) {
        const e = item.e;
        const t = types[e.type] || {};
        const img = imageUrl(e.img);
        const place = [e.locality, e.area].filter(Boolean).join(', ');
        return '<li><button type="button" data-id="' + esc(e.id) + '">' +
          '<span class="mv-thumb">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : esc(t.icon || '')) + '</span>' +
          '<span><strong>' + esc(e.name) + '</strong><span class="mv-meta">' +
          esc([t.label, place].filter(Boolean).join(' · ')) + '</span>' +
          (window.AVPending ? window.AVPending.chipHtml(e) : '') + '</span></button></li>';
      }).join('') + '</ul>';
  };

  const showPanel = function () {
    const view = trail[trail.length - 1];
    if (selected) markSelected(selected.marker, false);
    selected = view.item || null;
    if (selected) markSelected(selected.marker, true);
    cardBody.innerHTML = backHtml() + (view.item ? cardHtml(view.item.e) : listHtml());
    cardBody.scrollTop = 0;
    if (small.matches) toggleFilters(false);
    if (!card.open) card.show();
    document.getElementById('mv-card-title').focus();
    map.invalidateSize({ pan: false });
  };

  const openCard = function (item) {
    trail = [{ item: item }];
    showPanel();
  };

  const closeCard = function () {
    if (!card.open) return;
    if (selected) markSelected(selected.marker, false);
    selected = null;
    trail = [];
    card.close();
    map.invalidateSize({ pan: false });
  };

  const openList = function (filter) {
    trail.push({ filter: filter });
    setFilter(filter);
    showPanel();
    map.fitBounds(L.latLngBounds(shown.map(function (i) { return i.marker.getLatLng(); })), Object.assign({ maxZoom: 12 }, mapPadding()));
  };

  const goBack = function () {
    trail.pop();
    const view = trail[trail.length - 1];
    if (!view) return closeCard();
    if (view.filter) setFilter(view.filter);
    showPanel();
    if (view.item) cluster.zoomToShowLayer(view.item.marker);
  };

  cardBody.addEventListener('click', function (ev) {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.filter) openList({ key: b.dataset.filter, value: b.dataset.value });
    else if (b.dataset.id) {
      const item = all.find(function (i) { return i.e.id === b.dataset.id; });
      trail.push({ item: item });
      showPanel();
      cluster.zoomToShowLayer(item.marker);
    } else if ('back' in b.dataset) goBack();
    else if ('clear' in b.dataset) clearFilters();
  });

  cardClose.addEventListener('click', closeCard);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && ev.target.id !== 'mv-search') closeCard();
  });
  // Al girar el móvil o cambiar el ancho, la ficha pasa de lado a abajo.
  small.addEventListener('change', function () { map.invalidateSize({ pan: false }); });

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
      iconAnchor: [20, 20]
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
  let shown = [];
  const searchInput = document.getElementById('mv-search');

  // ---------- Filtros ----------
  // Dentro de un grupo basta con cumplir una opción; entre grupos, todos.
  // Un grupo sin nada marcado no filtra.
  const filters = [];
  const filtersBox = document.getElementById('mv-filters');
  const filtersToggle = document.getElementById('mv-filters-toggle');
  const filtersClear = document.getElementById('mv-filters-clear');
  const filtersDone = document.getElementById('mv-filters-done');

  const toggleFilters = function (open) {
    filtersBox.hidden = !open;
    filtersToggle.setAttribute('aria-expanded', String(open));
  };

  const syncChecks = function () {
    filters.forEach(function (f) {
      f.box.querySelectorAll('input').forEach(function (i) { i.checked = f.active.has(i.value); });
    });
  };

  // Deja puesto solo este filtro: { key, value }.
  const setFilter = function (filter) {
    searchInput.value = '';
    filters.forEach(function (f) {
      f.active.clear();
      if (f.key === filter.key) f.active.add(filter.value);
    });
    syncChecks();
    render();
  };

  const clearFilters = function () {
    filters.forEach(function (f) { f.active.clear(); });
    syncChecks();
    render();
  };

  const filterSummary = function () {
    return filters.filter(function (f) { return f.active.size; }).map(function (f) {
      return f.title + ': ' + f.names(Array.from(f.active)).join(', ');
    }).join(' · ');
  };

  const setBadge = function (node, n) {
    node.textContent = n;
    node.hidden = !n;
  };

  const render = function () {
    const q = fold(searchInput.value);
    shown = all.filter(function (item) {
      if (q && item.text.indexOf(q) === -1) return false;
      return filters.every(function (f) {
        return !f.active.size || f.values(item.e).some(function (v) { return f.active.has(v); });
      });
    });
    cluster.clearLayers();
    cluster.addLayers(shown.map(function (item) { return item.marker; }));

    let total = 0;
    filters.forEach(function (f) { setBadge(f.badge, f.active.size); total += f.active.size; });
    setBadge(document.getElementById('mv-filters-n'), total);
    filtersClear.disabled = !total;
    document.getElementById('mv-count').textContent = shown.length + ' en el mapa';
    filtersDone.textContent = 'Ver ' + shown.length + ' en el mapa';

    // Si el panel muestra un listado, sigue a los filtros.
    const view = trail[trail.length - 1];
    if (card.open && view && view.filter) {
      if (total) cardBody.innerHTML = backHtml() + listHtml();
      else goBack();
    }
  };

  // entries: [{ value, text, html }]. Solo salen las opciones que tiene alguna ficha.
  const addFilter = function (key, title, entries, values, open) {
    const counts = {};
    all.forEach(function (item) {
      new Set(values(item.e)).forEach(function (v) { counts[v] = (counts[v] || 0) + 1; });
    });
    const used = entries.filter(function (x) { return counts[x.value]; });
    if (!used.length) return;

    const box = document.createElement('details');
    box.open = open;
    box.innerHTML = '<summary>' + esc(title) + '<span class="mv-badge" hidden></span></summary>' +
      '<fieldset aria-label="' + esc(title) + '">' + used.map(function (x) {
        return '<label><input type="checkbox" value="' + esc(x.value) + '"><span>' + x.html + '</span>' +
          '<span class="mv-n">' + counts[x.value] + '</span></label>';
      }).join('') + '</fieldset>';
    const f = {
      key: key, title: title, box: box, active: new Set(), values: values, badge: box.querySelector('.mv-badge'),
      names: function (vs) {
        return vs.map(function (v) { return entries.find(function (x) { return x.value === v; }).text; });
      }
    };
    box.addEventListener('change', function (ev) {
      if (ev.target.checked) f.active.add(ev.target.value); else f.active.delete(ev.target.value);
      render();
    });
    filters.push(f);
    document.getElementById('mv-filter-groups').appendChild(box);
  };

  // Opciones de un campo de la ficha (necesita, ofrece…), reunidas de todos los tipos.
  const fieldOptions = function (key) {
    const names = new Set();
    Object.keys(types).forEach(function (slug) {
      (types[slug].fields || []).forEach(function (f) {
        if (f.key === key) (f.options || []).forEach(function (o) { names.add(o); });
      });
    });
    all.forEach(function (item) { fieldValues(item.e, key).forEach(function (v) { names.add(v); }); });
    return Array.from(names).sort(function (a, b) { return a.localeCompare(b, cfg.locale || 'es'); })
      .map(function (o) { return { value: o, text: o, html: esc(o) }; });
  };
  const fieldValues = function (e, key) {
    return [].concat((e.data || {})[key] || []).map(String);
  };

  filtersToggle.addEventListener('click', function () {
    const open = filtersBox.hidden;
    if (open && small.matches) closeCard();
    toggleFilters(open);
  });
  filtersDone.addEventListener('click', function () {
    toggleFilters(false);
    filtersToggle.focus();
  });
  filtersClear.addEventListener('click', function () {
    clearFilters();
    filtersToggle.focus();
  });

  searchInput.addEventListener('input', render);

  load().then(function (res) {
    res.types.forEach(function (t) { types[t.slug] = t; });

    res.items.forEach(function (e) {
      if (typeof e.lat !== 'number' || typeof e.lon !== 'number') return;
      const marker = L.marker(spread(e), { icon: markerIcon(e), title: e.name });
      if (window.AVPending) window.AVPending.decorateMarker(marker, e);
      const t = types[e.type] || {};
      const values = Object.keys(e.data || {}).map(function (k) { return [].concat(e.data[k]).join(' '); });
      const text = fold([e.name, t.label, e.locality, e.area].concat(values).join(' '));
      const item = { e: e, marker: marker, text: text };
      const show = function () {
        openCard(item);
        map.panInside(marker.getLatLng(), mapPadding());
      };
      marker.on('click', show);
      marker.on('keypress', function (ev) { if (ev.originalEvent.key === 'Enter') show(); });
      // Al agrupar y desagrupar, Leaflet vuelve a crear el icono.
      marker.on('add', function () { if (selected === item) markSelected(marker, true); });
      all.push(item);
    });

    if (res.types.length > 1) {
      addFilter('type', 'Qué', res.types.map(function (t) {
        return {
          value: t.slug,
          text: t.label_plural || t.label,
          html: '<span class="mv-dot" style="background:' + esc(t.color) + '"></span>' +
            esc((t.icon ? t.icon + ' ' : '') + (t.label_plural || t.label))
        };
      }), function (e) { return [e.type]; }, true);
    }
    (mapCfg.filters || []).forEach(function (f) {
      addFilter(f.key, f.label, fieldOptions(f.key), function (e) { return fieldValues(e, f.key); }, true);
    });
    if (layerDefs.length > 1) {
      addFilter('layer', 'Dónde', layerDefs.map(function (l) { return { value: l.slug, text: l.label, html: esc(l.label) }; }),
        function (e) { return [e.layer]; }, true);
    }
    if (window.innerWidth >= 1000) toggleFilters(true);
    render();

    // ?id=… (y los antiguos ?entity= / ?feature=) abren la ficha.
    const params = new URLSearchParams(location.search);
    const wanted = params.get('id') || params.get('item') || params.get('entity') || params.get('feature');
    if (wanted) {
      const hit = all.find(function (i) { return i.e.id === wanted.toUpperCase(); });
      if (hit) {
        openCard(hit);
        cluster.zoomToShowLayer(hit.marker);
      }
    }
  }).catch(function (err) {
    const div = document.createElement('div');
    div.className = 'mv-error';
    div.textContent = 'No se pudieron cargar los datos del mapa (' + err.message + ').';
    document.body.appendChild(div);
  });
})();

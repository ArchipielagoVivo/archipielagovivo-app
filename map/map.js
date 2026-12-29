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
  if (cfg.theme) {
    const root = document.documentElement.style;
    if (cfg.theme.primary) root.setProperty('--mv-primary', cfg.theme.primary);
    if (cfg.theme.accent) root.setProperty('--mv-accent', cfg.theme.accent);
  }

  // ---------- Mapa ----------
  const mapCfg = cfg.map || {};
  // ?vista=portada: el mapa de fondo de la portada (web/index.html). No se mueve;
  // al pulsar un marcador se abre su ficha en el mapa completo y, en cualquier
  // otro punto, el mapa completo centrado ahí (?en=latitud,longitud).
  const embedded = new URLSearchParams(location.search).get('vista') === 'portada';
  document.documentElement.classList.toggle('mv-embedded', embedded);
  const map = L.map('map', {
    zoomControl: false, scrollWheelZoom: !embedded, dragging: !embedded, doubleClickZoom: !embedded,
    touchZoom: !embedded, boxZoom: !embedded, keyboard: !embedded
  });
  // Hueco que ocupa el texto de la portada: a la izquierda o, en estrecho, arriba.
  const heroPadding = function () {
    const s = map.getSize();
    return s.x > 960 ? [s.x * 0.44, 40] : [16, Math.max(0, s.y - 260)];
  };
  const showAll = function () {
    if (!mapCfg.bounds) return map.setView(mapCfg.center || [0, 0], mapCfg.zoom || 3);
    // Solo aquí se admiten niveles intermedios: en un móvil, el 7 corta las islas de los extremos.
    map.options.zoomSnap = 0.25;
    map.fitBounds(mapCfg.bounds, embedded
      ? { paddingTopLeft: heroPadding(), paddingBottomRight: [16, 24], animate: false }
      : { maxZoom: mapCfg.boundsZoom, animate: false });
    map.options.zoomSnap = 1;
  };
  const at = (new URLSearchParams(location.search).get('en') || '').split(',').map(parseFloat);
  if (!embedded && at.length === 2 && Math.abs(at[0]) <= 90 && Math.abs(at[1]) <= 180) {
    map.setView(at, (mapCfg.boundsZoom || mapCfg.zoom || 3) + 1);
  } else {
    showAll();
  }
  const openAt = function (latlng) {
    window.top.location.href = new URL('?en=' + latlng.lat.toFixed(3) + ',' + latlng.lng.toFixed(3), location.href).href;
  };
  if (embedded) {
    map.on('resize', showAll);
    map.on('click', function (ev) { openAt(ev.latlng); });
    // Con el dedo, el toque lo recibe la portada (web/portada.js) y lo pasa por aquí.
    window.openMapAt = function (x, y) { openAt(map.containerPointToLatLng([x, y])); };
    document.addEventListener('click', function (ev) {
      const a = ev.target.closest('a[href^="http"]');
      if (a) a.target = '_top';
    }, true);
  }
  if (!embedded) L.control.zoom({ position: 'bottomright', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(map);
  L.tileLayer(mapCfg.tiles.url, {
    maxZoom: mapCfg.maxZoom || 18,
    attribution: mapCfg.tiles.attribution
  }).addTo(map);

  const cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 45, zoomToBoundsOnClick: !embedded });
  if (embedded) cluster.on('clusterclick', function (ev) { openAt(ev.layer.getLatLng()); });
  map.addLayer(cluster);

  const layerDefs = mapCfg.layers || [];

  // ---------- Zona de la ficha abierta ----------
  // El archivo de límites solo se pide cuando hace falta por primera vez.
  const zones = mapCfg.zones;
  const zoneLayer = L.geoJSON(null, {
    interactive: false,
    attribution: zones && zones.attribution
  });
  let zoneData = null;
  let zoneFor = null;      // ficha cuya zona se ha pedido la última
  const showZone = function (e) {
    zoneFor = e;
    zoneLayer.clearLayers().remove();
    if (!e || !zones || !window.AVScope || !(zones.levels || {})[(e.data || {})[zones.field]]) return;
    zoneData = zoneData || fetch(zones.url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
    zoneData.then(function (geo) {
      if (zoneFor !== e) return;
      const zone = window.AVScope.zoneOf(e, zones, geo.features);
      if (!zone) return;
      if (zone.circle) {
        zoneLayer.addLayer(L.circle([zone.circle.lat, zone.circle.lon], {
          radius: zone.circle.radius, interactive: false, className: 'mv-zone mv-zone-approx'
        })).addTo(map);
        return;
      }
      zoneLayer.addData(zone.feature).setStyle({
        className: 'mv-zone' + (zone.partial ? ' mv-zone-partial' : '')
      }).addTo(map);
    }).catch(function () { zoneData = null; });   // sin zona, el mapa sigue igual
  };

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
  // Un campo de filtro puede venir como lista o como texto separado por comas
  // (etiquetas). «Medio-ambiente» y «#medio ambiente» son la misma opción:
  // la regla es la misma que tagKey en inscripcion/form.js.
  const filterKey = function (s) {
    return fold(s).split(/[^a-z0-9]+/).filter(Boolean).join(' ') || fold(s).trim();
  };
  const fieldTexts = function (e, key) {
    const v = (e.data || {})[key];
    return (Array.isArray(v) ? v : String(v == null ? '' : v).split(/[,;\n]/))
      .map(function (x) { return String(x).replace(/^[#\s]+/, '').trim(); }).filter(filterKey);
  };
  const filterChips = function (e, key) {
    const f = filters.find(function (x) { return x.key === key; });
    const seen = new Set();
    return fieldTexts(e, key).filter(function (o) {
      const k = filterKey(o);
      return !seen.has(k) && seen.add(k);
    }).map(function (o) {
      const k = filterKey(o);
      const label = esc(f ? f.name(k) : o);
      return '<button type="button" class="mv-chip" data-filter="' + esc(key) + '" data-value="' + esc(k) +
        '" title="Ver todas las fichas con «' + label + '»">' + label + '</button>';
    }).join(' ');
  };

  // De oficio: la añadió el equipo con información pública, sin que se inscribieran.
  const teamNote = function (e) {
    return '<div class="mv-team"><p>El equipo de ' + esc(cfg.name) + ' añadió esta ficha de oficio, con información pública. ' +
      'La entidad no se ha inscrito.</p></div>';
  };
  // Al pie, para la propia entidad.
  const teamClaim = function (e) {
    const url = '../mi-ficha/?oficio=' + encodeURIComponent(e.id);
    return '<section class="mv-claim" aria-labelledby="mv-claim-title"><h4 id="mv-claim-title">¿Es suya esta entidad?</h4>' +
      '<a class="mv-claim-accept" href="' + esc(url) + '">Aceptar y completar la ficha</a>' +
      '<a class="mv-claim-delete" href="' + esc(url + '&para=eliminar') + '">Eliminarla</a></section>';
  };

  // Próximas actividades de cada entidad, de la agenda. Llegan aparte: si fallan,
  // la ficha se ve igual.
  const activities = new Map();
  const agendaHtml = function (e) {
    const own = activities.get(e.id) || [];
    if (!own.length) return '';
    const page = '../agenda.html';
    return '<h4>Próximas actividades</h4><ul class="mv-agenda">' + own.slice(0, 3).map(function (a) {
      return '<li><a href="' + page + '#actividad-' + a.id + '">' + esc(a.title) + '</a>' +
        (a.cancelled ? ' <strong>(cancelada)</strong>' : '') + '<br>' + esc(window.AVAgenda.when(a)) + '</li>';
    }).join('') + '</ul>' +
      (own.length > 3 ? '<p><a href="' + page + '">Y ' + (own.length - 3) + ' más en la agenda</a></p>' : '');
  };

  const cardHtml = function (e) {
    const t = types[e.type] || { fields: [], label: '' };
    const data = e.data || {};
    const pending = e.verification_status === 'pending';
    const team = !!window.AVPending && window.AVPending.isTeam(e);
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
      const html = isFilter(f.key) ? filterChips(e, f.key) : fieldValue(f, v);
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

    // Las verificadas tienen página propia, con su imagen al compartirla.
    const share = cfg.shareUrl && !pending
      ? cfg.shareUrl.replace(/\/*$/, '/') + encodeURIComponent(e.id) + '/'
      : location.origin + location.pathname + '?id=' + encodeURIComponent(e.id);
    const day = function (d) { return d ? esc(new Date(d).toLocaleDateString(cfg.locale || 'es')) : ''; };
    const dates = [
      ['Creación', day(e.created_at)],
      ['Primera verificación', pending ? '' : day(e.first_verified_at || e.verified_at)],
      ['Última modificación', day(e.content_updated_at)]
    ].filter(function (d) { return d[1]; });
    const chip = window.AVPending ? window.AVPending.chipHtml(e) : '';

    return '<h2 id="mv-card-title" tabindex="-1">' + esc(e.name) + '</h2>' +
      (!img ? ''
        : '<div class="mv-img' + (pending ? ' av-pending-img' : '') + (team ? ' av-team' : '') + '"><img src="' + esc(img) + '" alt="" loading="lazy"></div>') +
      '<p class="mv-meta"><em>' + esc((t.icon ? t.icon + ' ' : '') + t.label) + '</em></p>' +
      (place ? '<p class="mv-meta">📍 ' + esc(place) + '</p>' : '') +
      (team ? teamNote(e) : '') +
      agendaHtml(e) +
      sections.map(function (s) {
        return (s.name ? '<h4>' + esc(s.name) + '</h4>' : '') + s.rows.join('');
      }).join('') +
      '<h4>Sobre esta ficha</h4>' +
      '<p class="mv-about">ID ' + esc(e.id) +
        (pending ? ' · ' + (chip || esc(cfg.pendingLabel || 'Pendiente de verificación')) : '') + '</p>' +
      '<dl class="mv-dates">' + dates.map(function (d) {
        return '<div><dt>' + d[0] + '</dt><dd>' + d[1] + '</dd></div>';
      }).join('') + '</dl>' +
      '<div class="mv-share"><a href="' + esc(share) + '">Enlace a esta ficha</a></div>' +
      (team ? teamClaim(e) : '<p class="mv-own">¿Es su ficha? <a href="../mi-ficha/">Entren para cambiarla</a>.</p>');
  };

  const small = window.matchMedia('(max-width: 760px)');
  const card = document.getElementById('mv-card');
  const cardBody = document.getElementById('mv-card-body');
  const cardClose = document.getElementById('mv-card-close');
  const list = document.getElementById('mv-list');
  const listBody = document.getElementById('mv-list-body');
  // Con sitio, el listado va en una segunda banda junto a la ficha.
  // Sin sitio, comparten panel y se pasa de uno a otra con «Volver».
  const wide = window.matchMedia('(min-width: 1200px)');
  let selected = null;     // ficha abierta
  let listOpen = false;
  let front = 'card';      // cuál se ve cuando solo cabe uno

  const markSelected = function (marker, on) {
    const node = marker.getElement();
    if (node) node.classList.toggle('mv-selected', on);
  };

  // Margen para que los marcadores no queden debajo de los filtros abiertos.
  const mapPadding = function () {
    const left = filtersBox.hidden || small.matches ? 0 : filtersBox.offsetWidth;
    return { paddingTopLeft: [left + 50, 50], paddingBottomRight: [50, 50] };
  };

  const FUNNEL = '<svg class="mv-funnel" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/></svg>';

  // Todo / Entidades / Personas: es el mismo filtro que «Qué».
  const typeSwitch = function () {
    const f = filters.find(function (x) { return x.key === 'type'; });
    if (!f) return '';
    const base = matching(f);
    const slugs = Object.keys(types);
    const everything = !f.active.size || f.active.size === slugs.length;
    const button = function (value, label, n, on) {
      return '<button type="button" data-type="' + esc(value) + '" aria-pressed="' + on + '"' +
        (n || on ? '' : ' disabled') + '>' + esc(label) + ' <span>' + n + '</span></button>';
    };
    return '<div class="mv-switch" role="group" aria-label="Qué se muestra">' +
      button('', 'Todo', base.length, everything) +
      slugs.map(function (slug) {
        const n = base.filter(function (i) { return i.e.type === slug; }).length;
        return button(slug, types[slug].label_plural || types[slug].label, n, !everything && f.active.has(slug));
      }).join('') + '</div>';
  };

  const listHtml = function () {
    const active = filters.filter(function (f) { return f.active.size && f.key !== 'type'; });
    return (selected && !wide.matches
      ? '<button type="button" class="mv-back" data-back>← Volver a ' + esc(selected.e.name) + '</button>' : '') +
      '<h2 id="mv-list-title" tabindex="-1">' + FUNNEL + '<span>' + (active.map(function (f) {
        return '<small>' + esc(f.title) + '</small>' + esc(Array.from(f.active).map(f.name).join(', '));
      }).join('') || 'Listado') + '</span></h2>' +
      typeSwitch() +
      '<p class="mv-meta">' + shown.length + (shown.length === 1 ? ' ficha' : ' fichas') +
      ' · <button type="button" class="mv-link" data-clear>Quitar filtro</button></p>' +
      '<ul class="mv-items">' + shown.map(function (item) {
        const e = item.e;
        const t = types[e.type] || {};
        const img = imageUrl(e.img);
        const place = [e.locality, e.area].filter(Boolean).join(', ');
        return '<li><button type="button" data-id="' + esc(e.id) + '"' + (item === selected ? ' aria-current="true"' : '') + '>' +
          '<span class="mv-thumb">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : esc(t.icon || '')) + '</span>' +
          '<span><strong>' + esc(e.name) + '</strong><span class="mv-meta">' +
          esc([t.label, place].filter(Boolean).join(' · ')) + '</span>' +
          (window.AVPending ? window.AVPending.chipHtml(e) : '') + '</span></button></li>';
      }).join('') + '</ul>';
  };

  // Resalta en la ficha los valores por los que se está filtrando.
  const markChips = function () {
    cardBody.querySelectorAll('.mv-chip').forEach(function (b) {
      const f = filters.find(function (x) { return x.key === b.dataset.filter; });
      if (f && f.active.has(b.dataset.value)) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  };

  const paintCard = function () {
    cardBody.innerHTML = (listOpen && !wide.matches
      ? '<button type="button" class="mv-back" data-back>← Volver al listado</button>' : '') + cardHtml(selected.e);
    cardBody.scrollTop = 0;
    markChips();
  };

  // Abre y cierra las bandas según lo que haya y lo que quepa.
  const layout = function () {
    const showCard = !!selected && (wide.matches || !listOpen || front === 'card');
    const showList = listOpen && (wide.matches || !selected || front === 'list');
    if (showCard !== card.open) { if (showCard) card.show(); else card.close(); }
    if (showList !== list.open) { if (showList) list.show(); else list.close(); }
    if (small.matches && (showCard || showList)) toggleFilters(false);
    // Si entre las dos bandas y los filtros no queda mapa, los filtros se pliegan.
    const stage = filtersBox.parentElement;
    if (showCard && showList && stage.clientWidth < 640) toggleFilters(false);
    map.invalidateSize({ pan: false });
  };

  const openCard = function (item) {
    if (selected) markSelected(selected.marker, false);
    selected = item;
    markSelected(item.marker, true);
    showZone(item.e);
    front = 'card';
    paintCard();
    if (listOpen) listBody.querySelectorAll('[data-id]').forEach(function (b) {
      if (b.dataset.id === item.e.id) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    layout();
    document.getElementById('mv-card-title').focus();
  };

  const closeCard = function () {
    if (selected) markSelected(selected.marker, false);
    selected = null;
    showZone(null);
    if (listOpen) listBody.querySelectorAll('[aria-current]').forEach(function (b) { b.removeAttribute('aria-current'); });
    layout();
  };

  const closeList = function () {
    listOpen = false;
    front = 'card';
    layout();
  };

  const closeAll = function () {
    listOpen = false;
    closeCard();
  };

  // Lleva el mapa hasta el marcador, aunque esté dentro de un grupo.
  const reveal = function (item) {
    cluster.zoomToShowLayer(item.marker, function () { map.panInside(item.marker.getLatLng(), mapPadding()); });
  };

  const openList = function (filter) {
    listOpen = true;
    front = 'list';
    setFilter(filter);
    listBody.scrollTop = 0;
    layout();
    document.getElementById('mv-list-title').focus();
    // Una ficha de «toda Canarias» no tiene un punto propio al que acercarse.
    const near = shown.some(function (i) { return i.e.location_level !== 'region'; });
    map.fitBounds(L.latLngBounds(shown.map(function (i) { return i.marker.getLatLng(); })),
      Object.assign({ maxZoom: near ? 12 : 8 }, mapPadding()));
  };

  cardBody.addEventListener('click', function (ev) {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.filter) openList({ key: b.dataset.filter, value: b.dataset.value });
    else if ('back' in b.dataset) {
      front = 'list';
      paintList();
      layout();
      document.getElementById('mv-list-title').focus();
    }
  });

  const paintList = function () { listBody.innerHTML = listHtml(); };

  listBody.addEventListener('click', function (ev) {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.id) {
      const item = all.find(function (i) { return i.e.id === b.dataset.id; });
      openCard(item);
      reveal(item);
    } else if ('type' in b.dataset) {
      const f = filters.find(function (x) { return x.key === 'type'; });
      f.active.clear();
      if (b.dataset.type) f.active.add(b.dataset.type);
      syncChecks();
      render();
      const again = listBody.querySelector('[data-type="' + b.dataset.type + '"]');
      if (again) again.focus();
    } else if ('back' in b.dataset) {
      openCard(selected);
      reveal(selected);
    } else if ('clear' in b.dataset) {
      clearFilters();
    }
  });

  cardClose.addEventListener('click', function () { if (wide.matches) closeCard(); else closeAll(); });
  document.getElementById('mv-list-close').addEventListener('click', function () {
    if (wide.matches) closeList(); else closeAll();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape' || ev.target.id === 'mv-search') return;
    if (!wide.matches) closeAll();
    else if (list.open && (!card.open || list.contains(ev.target))) closeList();
    else closeCard();
  });
  wide.addEventListener('change', function () {
    if (selected) paintCard();
    if (listOpen) paintList();
    layout();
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

  if (!mapCfg.dataUrl && !embedded && window.AVAgenda) {
    rest('public_activities?select=id,item_id,title,starts_on,starts_at,ends_on,ends_at,cancelled&ends_on=gte.' +
      window.AVAgenda.today() + '&order=starts_on,starts_at.nullsfirst').then(function (rows) {
      rows.forEach(function (a) { activities.set(a.item_id, (activities.get(a.item_id) || []).concat(a)); });
      if (selected && activities.has(selected.e.id)) paintCard();
    }).catch(function () {});
  }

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

  const setBadge = function (node, n) {
    node.textContent = n;
    node.hidden = !n;
  };

  // Fichas que cumplen la búsqueda y los filtros; `except` deja uno fuera.
  const matching = function (except) {
    const q = fold(searchInput.value);
    return all.filter(function (item) {
      if (q && item.text.indexOf(q) === -1) return false;
      return filters.every(function (f) {
        return f === except || !f.active.size || f.values(item.e).some(function (v) { return f.active.has(v); });
      });
    });
  };

  const render = function () {
    shown = matching();
    cluster.clearLayers();
    cluster.addLayers(shown.map(function (item) { return item.marker; }));

    let total = 0;
    filters.forEach(function (f) { setBadge(f.badge, f.active.size); total += f.active.size; });
    setBadge(document.getElementById('mv-filters-n'), total);
    filtersToggle.setAttribute('aria-label', 'Filtros' + (total ? ': ' + total + (total === 1 ? ' activo' : ' activos') : ''));
    filtersClear.disabled = !total;
    document.getElementById('mv-count').textContent = shown.length + ' en el mapa';
    filtersDone.textContent = 'Ver ' + shown.length + ' en el mapa';

    markChips();
    // El listado sigue a los filtros y se cierra cuando no queda ninguno.
    if (listOpen) {
      if (total) paintList();
      else {
        const inList = list.contains(document.activeElement);
        closeList();
        if (selected) {
          if (!wide.matches) paintCard();
          if (inList) document.getElementById('mv-card-title').focus();
        }
      }
    }
  };

  // Buscador dentro de un grupo con muchas opciones (etiquetas).
  const addOptionSearch = function (box, title) {
    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'mv-option-search';
    input.placeholder = 'Buscar en ' + title.toLowerCase() + '…';
    input.setAttribute('aria-label', input.placeholder.replace('…', ''));
    input.addEventListener('input', function () {
      const q = filterKey(input.value);
      box.querySelectorAll('label').forEach(function (l) {
        const c = l.querySelector('input');
        l.hidden = !!q && !c.checked && filterKey(l.children[1].textContent).indexOf(q) === -1;
      });
    });
    box.querySelector('fieldset').prepend(input);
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
      name: function (v) {
        const x = entries.find(function (y) { return y.value === v; });
        return x ? x.text : v;
      }
    };
    if (used.length > 12) addOptionSearch(box, title);
    box.addEventListener('change', function (ev) {
      if (ev.target.type !== 'checkbox') return;
      if (ev.target.checked) f.active.add(ev.target.value); else f.active.delete(ev.target.value);
      render();
    });
    filters.push(f);
    document.getElementById('mv-filter-groups').appendChild(box);
  };

  // Opciones de un campo de la ficha (necesita, ofrece, etiquetas…). Manda la
  // grafía de las opciones del campo; si es texto libre, la que más se repite.
  const fieldOptions = function (key) {
    const names = {};
    const add = function (text, n) {
      const k = filterKey(text);
      names[k] = names[k] || {};
      names[k][text] = (names[k][text] || 0) + n;
    };
    Object.keys(types).forEach(function (slug) {
      (types[slug].fields || []).forEach(function (f) {
        if (f.key === key) (f.options || []).forEach(function (o) { add(o, Infinity); });
      });
    });
    all.forEach(function (item) { fieldTexts(item.e, key).forEach(function (o) { add(o, 1); }); });
    return Object.keys(names).map(function (k) {
      const text = Object.keys(names[k]).reduce(function (a, b) { return names[k][b] > names[k][a] ? b : a; });
      return { value: k, text: text, html: esc(text) };
    }).sort(function (a, b) { return a.text.localeCompare(b.text, cfg.locale || 'es'); });
  };
  const fieldValues = function (e, key) { return fieldTexts(e, key).map(filterKey); };

  filtersToggle.addEventListener('click', function () {
    const open = filtersBox.hidden;
    if (open && small.matches) closeAll();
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
        if (embedded) {
          window.top.location.href = new URL('?id=' + encodeURIComponent(e.id), location.href).href;
          return;
        }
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
      addFilter(f.key, f.label, fieldOptions(f.key), function (e) { return fieldValues(e, f.key); }, !f.closed);
    });
    if (layerDefs.length > 1) {
      addFilter('layer', 'Dónde', layerDefs.map(function (l) { return { value: l.slug, text: l.label, html: esc(l.label) }; }),
        function (e) { return [e.layer]; }, true);
    }
    render();

    // ?id=… (y los antiguos ?entity= / ?feature=) abren la ficha.
    const params = new URLSearchParams(location.search);
    const wanted = params.get('id') || params.get('item') || params.get('entity') || params.get('feature');
    const openId = function (id) {
      const hit = all.find(function (i) { return i.e.id === id.toUpperCase(); });
      if (hit) {
        openCard(hit);
        reveal(hit);
      }
      return !!hit;
    };
    // Si se unió a otra ficha, se abre esa.
    if (wanted && !openId(wanted) && !mapCfg.dataUrl) {
      rest('rpc/merged_into?p_id=' + encodeURIComponent(wanted))
        .then(function (id) { if (id) openId(id); }).catch(function () {});
    }
  }).catch(function (err) {
    const div = document.createElement('div');
    div.className = 'mv-error';
    div.textContent = 'No se pudieron cargar los datos del mapa (' + err.message + ').';
    document.body.appendChild(div);
  });
})();

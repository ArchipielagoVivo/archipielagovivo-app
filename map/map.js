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
  // Pasos del mapa según el zoom (map.steps): -1 todas en un número, 0 por provincia,
  // 1 por isla, 2 por comarca, 3 por municipio, 4 cada ficha suelta salvo donde no
  // quepan y 5 todas sueltas. La vista inicial va siempre por islas, aunque en una
  // pantalla pequeña abra con menos zoom.
  const steps = mapCfg.steps;
  let firstZoom = 0;
  const setFirstZoom = function () {
    firstZoom = mapCfg.zoom || 3;
    if (!mapCfg.bounds) return;
    map.options.zoomSnap = 0.25;
    firstZoom = Math.min(mapCfg.boundsZoom || Infinity, map.getBoundsZoom(mapCfg.bounds, false, L.point(28, 28)));
    map.options.zoomSnap = 1;
  };
  const stepAt = function (zoom) {
    if (!steps) return 5;
    if (embedded) return 1;
    if (zoom >= steps.all) return 5;
    if (zoom >= steps.item) return 4;
    if (zoom >= steps.municipality) return 3;
    if (zoom >= steps.comarca) return 2;
    if (zoom >= Math.min(steps.island, firstZoom)) return 1;
    return zoom >= steps.province ? 0 : -1;
  };
  const showAll = function () {
    if (!mapCfg.bounds) return map.setView(mapCfg.center || [0, 0], mapCfg.zoom || 3);
    // Solo aquí se admiten niveles intermedios: en un móvil, el 7 corta las islas de los extremos.
    map.options.zoomSnap = 0.25;
    map.fitBounds(mapCfg.bounds, embedded
      ? { paddingTopLeft: heroPadding(), paddingBottomRight: [16, 24], animate: false }
      : { maxZoom: mapCfg.boundsZoom, padding: [14, 14], animate: false });
    map.options.zoomSnap = 1;
  };
  const at = (new URLSearchParams(location.search).get('en') || '').split(',').map(parseFloat);
  if (!embedded && at.length === 2 && Math.abs(at[0]) <= 90 && Math.abs(at[1]) <= 180) {
    map.setView(at, (mapCfg.boundsZoom || mapCfg.zoom || 3) + 1);
  } else {
    showAll();
  }
  setFirstZoom();
  const openAt = function (latlng) {
    window.top.location.href = new URL('?en=' + latlng.lat.toFixed(3) + ',' + latlng.lng.toFixed(3), location.href).href;
  };
  if (embedded) {
    map.on('resize', showAll);
    map.on('click', function (ev) { openAt(ev.latlng); });
    // Con el dedo, el toque lo recibe la portada (web/portada.js) y lo pasa por aquí.
    window.openMapAt = function (x, y) {
      const under = document.elementFromPoint(x, y);
      const wideButton = under && under.closest('.mv-wide button');
      if (wideButton) { wideButton.click(); return; }
      const at = map.project(map.containerPointToLatLng([x, y]));
      const res = placed(map.getZoom());
      const hit = res.slots.find(function (s) {
        return s.points[0].group && Math.hypot(s.x - at.x, s.y - at.y) <= res.size / 2;
      });
      if (hit) openGroup(hit.points[0].group);
      else openAt(map.unproject(at));
    };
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

  // Marcadores, y debajo las líneas que los unen a su sitio cuando se apartan.
  const pins = L.layerGroup().addTo(map);
  const leads = L.layerGroup().addTo(map);
  // Va antes que los marcadores para que se muevan a la vez que el zoom.
  map.on('zoomanim', function (ev) { arrange(ev.zoom, true); });
  map.on('zoomend', function () { arrange(map.getZoom()); });
  window.addEventListener('resize', function () {
    const before = firstZoom;
    setFirstZoom();
    if (firstZoom === before) return;
    cache = {};
    arrange(map.getZoom());
  });

  const layerDefs = mapCfg.layers || [];

  // ---------- Zona de la ficha abierta ----------
  // Los límites también sirven para no sacar los marcadores de su municipio.
  const zones = mapCfg.zones;
  const zoneLayer = L.geoJSON(null, {
    interactive: false,
    attribution: zones && zones.attribution
  });
  let zoneData = null;
  let zoneFeatures = [];
  const loadZones = function () {
    zoneData = zoneData || fetch(zones.url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
    return zoneData;
  };
  let zoneFor = null;      // ficha cuya zona se ha pedido la última
  const showZone = function (e) {
    zoneFor = e;
    zoneLayer.clearLayers().remove();
    if (!e || !zones || !window.AVScope || !(zones.levels || {})[(e.data || {})[zones.field]]) return;
    loadZones().then(function (geo) {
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

  // Un logo ancho o alto se encoge hasta caber entero en el círculo; los casi
  // cuadrados y las fotos lo llenan. Si la imagen falla, queda el icono del tipo.
  const FIT = 'data-fit';
  document.addEventListener('load', function (ev) {
    const i = ev.target;
    if (!i.hasAttribute || !i.hasAttribute(FIT) || !i.naturalHeight) return;
    const ratio = i.naturalWidth / i.naturalHeight;
    if (ratio > 0.8 && ratio < 1.25) return;
    const diagonal = Math.sqrt(1 + ratio * ratio);
    i.style.width = 100 * ratio / diagonal + '%';
    i.style.height = 100 / diagonal + '%';
  }, true);
  document.addEventListener('error', function (ev) {
    const i = ev.target;
    if (!i.hasAttribute || !i.hasAttribute(FIT)) return;
    i.parentElement.classList.add('no-img');
    i.replaceWith(i.getAttribute(FIT));
  }, true);
  const roundImg = function (img, icon) {
    return '<img ' + window.AVFotos.src(img, imageUrl(img), 160) + ' alt="" ' + FIT + '="' + esc(icon) + '" style="width:100%;height:100%">';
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
        (a.cancelled ? ' <strong>(' + window.AVAgenda.NOTICES[window.AVAgenda.notice(a)].toLowerCase() + ')</strong>' : '') + '<br>' + esc(window.AVAgenda.when(a)) + '</li>';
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
        : '<div class="mv-img' + (pending ? ' av-pending-img' : '') + (team ? ' av-team' : '') + '"><img ' + window.AVFotos.src(e.img, img, 640) + ' alt="" loading="lazy"></div>') +
      '<p class="mv-meta"><em>' + esc((t.icon ? t.icon + ' ' : '') + t.label) + '</em></p>' +
      (place ? '<p class="mv-meta">📍 ' + esc(place) + (e.location_level === 'exact' ? '' : ' · punto aproximado') + '</p>' : '') +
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
  let listGroup = null;    // listado de un grupo (toda Canarias, toda una isla), sin tocar los filtros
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

  // Fichas del listado; `except` deja un filtro fuera.
  const listed = function (except) {
    if (listGroup && listGroup.beyond) return beyond(except);
    const items = except ? matching(except) : shown;
    return listGroup ? items.filter(listGroup.has) : items;
  };

  // Todo / Entidades / Personas: es el mismo filtro que «Qué».
  const typeSwitch = function () {
    const f = filters.find(function (x) { return x.key === 'type'; });
    if (!f) return '';
    const base = listed(f);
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
    const items = listed();
    const group = listGroup || {};
    const more = listGroup ? 0 : beyond().length;
    const scoped = group.beyond || filters.some(function (f) { return f.key === SCOPE && f.active.size; });
    const active = filters.filter(function (f) { return f.active.size && f.key !== 'type'; });
    return (selected && !wide.matches
      ? '<button type="button" class="mv-back" data-back>← Volver a ' + esc(selected.e.name) + '</button>' : '') +
      '<h2 id="mv-list-title" tabindex="-1">' + (listGroup ? '' : FUNNEL) + '<span>' + (listGroup
        ? (listGroup.over ? '<small>' + esc(listGroup.over) + '</small>' : '') + esc(listGroup.name) : active.map(function (f) {
        return '<small>' + esc(f.title) + '</small>' + esc(Array.from(f.active).map(f.name).join(', '));
      }).join('') || 'Listado') + '</span></h2>' +
      typeSwitch() +
      '<p class="mv-meta">' + items.length + (items.length === 1 ? ' ficha' : ' fichas') +
      (listGroup ? '' : ' · <button type="button" class="mv-link" data-clear>Quitar filtro</button>') + '</p>' +
      (group.beyond ? '<p class="mv-meta">' + esc(scopes.coversNote) + '</p>' : '') +
      (more ? '<button type="button" class="mv-beyond" data-beyond>' + esc(scopes.coversLabel) + ', de otros sitios <span>' + more + '</span></button>' : '') +
      '<ul class="mv-items">' + items.map(function (item) {
        const e = item.e;
        const t = types[e.type] || {};
        const place = [e.locality, e.area].filter(Boolean).join(', ');
        return '<li><button type="button" data-id="' + esc(e.id) + '"' + (item === selected ? ' aria-current="true"' : '') + '>' +
          '<span class="mv-thumb">' + (e.img ? roundImg(e.img, t.icon || '') : esc(t.icon || '')) + '</span>' +
          '<span><strong>' + esc(e.name) + '</strong><span class="mv-meta">' +
          esc([t.label, place].filter(Boolean).join(' · ')) + '</span>' +
          (scoped && scopeOf(e) ? '<span class="mv-meta mv-scope">' + esc(scopes.label + ': ' + scopeName(scopeOf(e))) + '</span>' : '') +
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
    listGroup = null;
    front = 'card';
    layout();
  };

  const closeAll = function () {
    listOpen = false;
    listGroup = null;
    closeCard();
  };

  // Lleva el mapa hasta el marcador. Si no cabía y está en un «+N», se acerca hasta que quepa.
  const reveal = function (item) {
    // La de toda Canarias no tiene un sitio: se ve el archipiélago entero.
    if (item.everywhere) { showAll(); return; }
    // Con los filtros puestos no está en el mapa: se ve su ficha y el mapa se queda donde está.
    if (shown.indexOf(item) === -1) return;
    let z = map.getZoom();
    while (z < map.getMaxZoom() && !placed(z).alone.has(item)) z = Math.floor(z) + 1;
    if (z !== map.getZoom()) map.setView([item.e.lat, item.e.lon], z);
    else map.panInside(item.marker.getLatLng(), mapPadding());
  };

  // Listado de las fichas de un grupo, con los filtros como estén.
  const openGroupList = function (group) {
    listOpen = true;
    listGroup = group;
    front = 'list';
    paintList();
    listBody.scrollTop = 0;
    layout();
    document.getElementById('mv-list-title').focus();
  };

  const openList = function (filter) {
    listOpen = true;
    listGroup = null;
    front = 'list';
    setFilter(filter);
    listBody.scrollTop = 0;
    layout();
    document.getElementById('mv-list-title').focus();
    const here = onMap();
    if (here.length) map.fitBounds(itemBounds(here), Object.assign({ maxZoom: 12 }, mapPadding()));
    else showAll();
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
    } else if ('beyond' in b.dataset) {
      openGroupList(beyondGroup());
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
    const icon = t.icon || (e.name || '?').trim().charAt(0).toUpperCase();
    return L.divIcon({
      className: 'mv-pin',
      html: '<div class="mv-marker' + (e.img ? '' : ' no-img') + '"' + (t.color ? ' style="border-color:' + esc(t.color) + '"' : '') + '>' +
        (e.img ? roundImg(e.img, icon) : esc(icon)) + '</div>',
      iconSize: null
    });
  };

  // ---------- Reparto de los marcadores ----------
  // Cada ficha se ve por separado desde el zoom más alejado en que quepa. Las que
  // comparten sitio se colocan alrededor; los marcadores encogen si hay muchas.
  const SIZES = [40, 34, 28, 24];
  const GROUP_SIZES = [48, 42, 36, 30];  // los círculos por isla
  const mounted = new Map();     // item o «+N» → marcador puesto en el mapa
  let cache = {};

  // Funciones que dicen si un punto sigue en el municipio o la isla de la ficha.
  const land = {};
  const landOf = function (e, level, features) {
    const key = [level, e.area, level === 'municipality' ? e.locality : ''].join('|');
    if (key in land) return land[key];
    const zone = window.AVScope.zoneOf({ area: e.area, locality: e.locality, data: { l: level } },
      { field: 'l', levels: { municipality: { level: 'municipality' }, island: { level: 'island' } } }, features);
    if (!zone) return (land[key] = null);
    const g = zone.feature.geometry;
    const rings = [].concat.apply([], g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
    return (land[key] = window.AVPlace.inside(rings.map(function (ring) {
      return ring.map(function (c) { const p = map.project([c[1], c[0]], 0); return [p.x, p.y]; });
    })));
  };

  // ---------- Sumadas por isla, comarca o municipio ----------
  const itemBounds = function (items) {
    return L.latLngBounds(items.map(function (i) { return [i.e.lat, i.e.lon]; }));
  };

  const featureOf = function (e, level) {
    if (!window.AVScope || !zoneFeatures.length) return null;
    const zone = window.AVScope.zoneOf({ area: e.area, locality: e.locality, data: { l: level } },
      { field: 'l', levels: { [level]: { level: level } } }, zoneFeatures);
    return zone && zone.feature;
  };

  // Las de toda Canarias no están en un sitio: van siempre juntas en su círculo.
  const onMap = function () { return shown.filter(function (i) { return !i.everywhere; }); };

  // El círculo de la provincia va en el centro de sus islas, tengan o no fichas.
  const provinces = {};
  const provinceOf = function (def) {
    if (!provinces[def.province]) {
      const box = L.latLngBounds([]);
      layerDefs.forEach(function (l) {
        const f = l.province === def.province && featureOf({ area: l.label }, 'island');
        if (f) box.extend(L.geoJSON(f).getBounds());
      });
      provinces[def.province] = { id: 'p|' + def.province, name: def.province, at: box.isValid() ? box.getCenter() : null, named: true };
    }
    return provinces[def.province];
  };
  const EVERYTHING = { id: 'todas', name: 'Todas', at: null };

  // A qué isla, comarca y municipio pertenece. Si solo dice la isla, se queda en
  // un círculo de su isla: no se cuenta en ningún municipio.
  const setPlaces = function (item) {
    const e = item.e;
    const slug = e.layer || '';
    const def = layerDefs.find(function (l) { return l.slug === slug; }) || { label: 'Otras' };
    const group = function (id, name, feature) {
      return { id: id, name: name, at: feature ? L.geoJSON(feature).getBounds().getCenter() : null };
    };
    item.everywhere = !!def.everywhere;
    if (item.everywhere) {
      item.province = item.island = item.region = item.town =
        { id: slug, name: def.label, at: def.at ? L.latLng(def.at) : null, named: true, everywhere: true };
      return;
    }
    item.island = group(slug, def.label, featureOf(e, 'island'));
    item.province = def.province ? provinceOf(def) : item.island;
    const rest = Object.assign(group(slug + '|', (cfg.placeLabels || {}).wholeArea || def.label), { named: true });
    const town = e.location_level === 'region' || !e.locality ? null : featureOf(e, 'municipality');
    const region = town && featureOf(e, 'comarca');
    // La Graciosa es de un municipio de Lanzarote, pero se cuenta aparte.
    const own = town && filterKey(town.properties.island) === filterKey(def.label);
    item.town = own ? Object.assign(group(slug + '|m|' + town.properties.name, town.properties.name, town), { named: true })
      : e.locality ? Object.assign(group(slug + '|m|' + filterKey(e.locality), e.locality), { named: true }) : rest;
    item.region = own && region
      ? Object.assign(group(slug + '|c|' + region.properties.name, region.properties.name, region), { named: true }) : item.town;
  };

  const groupsAt = function (step) {
    const list = {};
    const level = step === 0 ? 'province' : step === 1 ? 'island' : step === 2 ? 'region' : 'town';
    shown.forEach(function (i) {
      const g = step < 0 ? EVERYTHING : i[level];
      (list[g.id] = list[g.id] || { place: g, items: [] }).items.push(i);
    });
    return Object.keys(list).map(function (id) { return list[id]; });
  };

  const groupPoint = function (g, zoom) {
    const p = map.project(g.place.at || itemBounds(g.items).getCenter(), zoom);
    return { id: 'g:' + g.place.id, key: 'g:' + g.place.id, x: p.x, y: p.y, exact: true, group: g };
  };

  const moved = function (slot) { return Math.hypot(slot.x - slot.points[0].x, slot.y - slot.points[0].y); };

  // Fichas sueltas donde quepan; en los municipios donde no, sigue el círculo. El
  // que más se desborda se queda sumado hasta que el resto cabe cerca de su sitio.
  const placedWhereFits = function (zoom, points) {
    const size = SIZES[1];
    const groups = groupsAt(3).filter(function (g) { return g.items.length > 1; });
    const held = new Set();
    for (;;) {
      const inside = new Set();
      held.forEach(function (g) { g.items.forEach(function (i) { inside.add(i); }); });
      const all = points.filter(function (p) { return !inside.has(p.item); })
        .concat(Array.from(held).map(function (g) { return groupPoint(g, zoom); }));
      const res = window.AVPlace.place(all, { sizes: [size], gap: 3, far: 160 });
      const worst = {};
      res.slots.forEach(function (s) {
        const far = s.points.length > 1 ? Infinity : moved(s);
        if (far <= size * 2.4) return;
        s.points.forEach(function (p) { if (p.item) worst[p.item.town.id] = (worst[p.item.town.id] || 0) + 1; });
      });
      const next = groups.filter(function (g) { return worst[g.place.id] && !held.has(g); })
        .sort(function (a, b) { return worst[b.place.id] - worst[a.place.id] || b.items.length - a.items.length; })[0];
      if (!next) return res;
      held.add(next);
    }
  };

  // El nombre va debajo del círculo o, si ahí pisa algo, encima; si tampoco cabe,
  // no sale (queda al pasar el ratón). Primero, los de más fichas.
  const nameSlots = function (res) {
    const taken = res.slots.map(function (s) {
      return [s.x - res.size / 2, s.y - res.size / 2, s.x + res.size / 2, s.y + res.size / 2];
    });
    res.slots.filter(function (s) { return s.points[0].group && s.points[0].group.place.named; })
      .sort(function (a, b) { return b.points[0].group.items.length - a.points[0].group.items.length; })
      .forEach(function (s) {
        const half = s.points[0].group.place.name.length * 3.5 + 3;
        const box = function (y) { return [s.x - half, y, s.x + half, y + 15]; };
        const free = function (b) {
          return !taken.some(function (t) { return b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]; });
        };
        const below = box(s.y + res.size / 2 + 1), above = box(s.y - res.size / 2 - 16);
        s.name = free(below) ? 'below' : free(above) ? 'above' : '';
        if (s.name) taken.push(s.name === 'below' ? below : above);
      });
  };

  const placed = function (zoom) {
    if (cache[zoom]) return cache[zoom];
    const step = stepAt(zoom);
    const scale = map.getZoomScale(zoom, 0);
    const scaled = function (test) {
      return test && function (x, y) { return test(x / scale, y / scale); };
    };
    const itemPoint = function (item) {
      const e = item.e;
      const p = map.project([e.lat, e.lon], zoom);
      return {
        id: e.id, item: item, x: p.x, y: p.y, key: e.lat + ',' + e.lon, exact: e.location_level === 'exact',
        inTown: scaled(item.inTown), inIsland: scaled(item.inIsland)
      };
    };
    // Una sola ficha no es una suma: sale con su marcador.
    const point = function (g) {
      if (g.items.length > 1) return groupPoint(g, zoom);
      const p = itemPoint(g.items[0]);
      const at = g.place.everywhere && g.place.at && map.project(g.place.at, zoom);
      return at ? Object.assign(p, { x: at.x, y: at.y, key: g.place.id }) : p;
    };
    const loose = function () {
      return onMap().map(itemPoint).concat(groupsAt(1).filter(function (g) { return g.place.everywhere; }).map(point));
    };
    let res;
    if (step === 4) res = placedWhereFits(zoom, loose());
    else if (step < 4) {
      res = window.AVPlace.place(groupsAt(step).map(point), { sizes: map.getSize().x < 640 ? GROUP_SIZES.slice(2) : GROUP_SIZES, gap: 2, far: 2000, reach: 0.35 });
    } else {
      // En el último nivel ya no se puede acercar más: se reparten todas, por lejos que queden.
      res = window.AVPlace.place(loose(), { sizes: SIZES, gap: 3, far: zoom >= map.getMaxZoom() ? 2000 : 160 });
    }
    nameSlots(res);
    res.alone = new Set();
    res.slots.forEach(function (s) { if (s.points.length === 1 && s.points[0].item) res.alone.add(s.points[0].item); });
    return (cache[zoom] = res);
  };

  // Pasa al siguiente nivel en el que ese grupo se reparte; los que no lo cambian se saltan.
  const openGroup = function (g, from, still) {
    if (embedded) {
      window.top.location.href = new URL('?isla=' + encodeURIComponent(g.place.id), location.href).href;
      return;
    }
    // Las de toda Canarias no se reparten por el mapa: se ven en el listado.
    if (g.place.everywhere) { openGroupList(wideGroup(g.place)); return; }
    const whole = function (z) {
      return placed(z).slots.some(function (s) {
        const other = s.points[0].group;
        return other && other.items.length === g.items.length && other.items.indexOf(g.items[0]) !== -1;
      });
    };
    let z = Math.floor(from) + 1;
    while (z < map.getMaxZoom() && whole(z)) z++;
    map.setView(itemBounds(g.items).getCenter(), Math.min(z, map.getMaxZoom()), { animate: !still });
  };

  const groupMarker = function (g, at, name) {
    const marker = L.marker(at, {
      icon: L.divIcon({
        className: 'mv-pin',
        html: '<div class="mv-marker mv-more">' + g.items.length + '</div>' +
          (name ? '<span class="mv-more-name mv-more-' + name + '">' + esc(g.place.name) + '</span>' : ''),
        iconSize: null
      }),
      title: g.place.name + ': ' + g.items.length + ' fichas'
    });
    marker.on('click', function () { openGroup(g, map.getZoom()); });
    marker.on('keypress', function (ev) { if (ev.originalEvent.key === 'Enter') openGroup(g, map.getZoom()); });
    return marker;
  };

  const moreMarker = function (slot, at, zoom) {
    const names = slot.points.map(function (p) { return p.item.e.name; });
    const marker = L.marker(at, {
      icon: L.divIcon({ className: 'mv-pin', html: '<div class="mv-marker mv-more">+' + names.length + '</div>', iconSize: null }),
      title: names.join(', ')
    });
    const open = function () {
      if (embedded) openAt(L.latLng(slot.points[0].item.e.lat, slot.points[0].item.e.lon));
      else map.setView(map.unproject([slot.points[0].x, slot.points[0].y], zoom), Math.min(map.getMaxZoom(), Math.floor(zoom) + 2));
    };
    marker.on('click', open);
    marker.on('keypress', function (ev) { if (ev.originalEvent.key === 'Enter') open(); });
    return marker;
  };

  // Botones fijos, cuando no se ven en el mapa: las fichas de toda Canarias y, si se ha acercado tanto el mapa
  // que ya no se ven, las que solo dicen la isla en la que se está.
  const wideBox = document.getElementById('mv-wide');
  let wideGroups = [];
  const wideGroup = function (place) {
    return { id: place.id, name: place.name, has: function (i) { return i.town.id === place.id; } };
  };
  const paintWide = function () {
    wideGroups = [];
    const view = map.getBounds();
    const inView = new Set();
    placed(map.getZoom()).slots.forEach(function (s) {
      if (!view.contains(map.unproject([s.x, s.y]))) return;
      s.points.forEach(function (p) { (p.group ? p.group.items : [p.item]).forEach(function (i) { inView.add(i); }); });
    });
    const away = shown.find(function (i) { return i.everywhere && !inView.has(i); });
    if (away) wideGroups.push(wideGroup(away.town));
    if (stepAt(map.getZoom()) > 1) {
      const center = map.project(map.getCenter(), 0);
      const lost = onMap().find(function (i) {
        return i.town.id === i.island.id + '|' && !inView.has(i) && i.inIsland && i.inIsland(center.x, center.y);
      });
      if (lost) {
        wideGroups.push(Object.assign(wideGroup(lost.town), { over: lost.island.name }));
      }
    }
    wideGroups = wideGroups.filter(function (g) { return (g.n = shown.filter(g.has).length); });
    const others = beyond().length;
    if (others) wideGroups.push(Object.assign(beyondGroup(), { n: others }));
    const html = wideGroups.map(function (g) {
      return '<button type="button" data-group="' + esc(g.id) + '" title="' + esc((g.over ? g.over + ' · ' : '') + g.name + ': ver el listado') + '">' +
        esc(g.name) + ' <span>' + g.n + '</span></button>';
    }).join('');
    // Solo se repinta si cambia, para no perder el foco.
    if (wideBox.dataset.html !== html) { wideBox.innerHTML = html; wideBox.dataset.html = html; }
  };
  map.on('moveend', function () { if (all.length) paintWide(); });
  wideBox.addEventListener('click', function (ev) {
    const b = ev.target.closest('button');
    const g = b && wideGroups.find(function (x) { return x.id === b.dataset.group; });
    if (!g) return;
    if (embedded) window.top.location.href = new URL('?isla=' + encodeURIComponent(g.id), location.href).href;
    else openGroupList(g);
  });

  // moving: el zoom se está animando; solo se mueven los que ya están puestos.
  const arrange = function (zoom, moving) {
    if (!window.AVPlace) return;
    const res = placed(zoom);
    leads.clearLayers();
    const keep = new Set();
    const dots = new Set();
    res.slots.forEach(function (slot) {
      const at = map.unproject([slot.x, slot.y], zoom);
      const item = slot.points.length === 1 ? slot.points[0].item : null;
      if (moving) {
        if (item && mounted.has(item)) item.marker.setLatLng(at);
        return;
      }
      const p = slot.points[0];
      const key = item || (p.group || slot);
      keep.add(key);
      if (mounted.has(key)) mounted.get(key).setLatLng(at);
      else {
        const marker = item ? item.marker.setLatLng(at) : p.group ? groupMarker(p.group, at, slot.name) : moreMarker(slot, at, zoom);
        mounted.set(key, marker);
        pins.addLayer(marker);
      }
      if (Math.hypot(slot.x - p.x, slot.y - p.y) < res.size * 0.4) return;
      const home = map.unproject([p.x, p.y], zoom);
      leads.addLayer(L.polyline([home, at], { interactive: false, className: 'mv-lead' + (p.exact || p.group ? '' : ' mv-lead-approx') }));
      if (dots.has(p.key)) return;
      dots.add(p.key);
      leads.addLayer(L.circleMarker(home, { interactive: false, radius: 3.5, className: 'mv-lead-dot' }));
    });
    if (moving) return;
    mounted.forEach(function (marker, key) {
      if (keep.has(key)) return;
      pins.removeLayer(marker);
      mounted.delete(key);
    });
    map.getContainer().style.setProperty('--mv-pin', res.size + 'px');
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
    rest('public_activities?select=*&ends_on=gte.' +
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

  // Fichas que cumplen la búsqueda y los filtros; `except` y `also` dejan alguno fuera.
  const matching = function (except, also) {
    const q = fold(searchInput.value);
    return all.filter(function (item) {
      if (q && item.text.indexOf(q) === -1) return false;
      return filters.every(function (f) {
        return f === except || f === also || !f.active.size || f.values(item.e).some(function (v) { return f.active.has(v); });
      });
    });
  };

  // Ámbito que dice la ficha, y los ámbitos en los que sale (config/site.js → map.scopes).
  const scopes = window.AVScope && mapCfg.scopes;
  const SCOPE = 'scope';
  let scopeOptions = [];
  const scopeOf = function (e) {
    const v = scopes && (e.data || {})[scopes.field];
    return scopeOptions.indexOf(v) === -1 ? '' : v;
  };
  const scopeName = function (v) { return v.replace(/^\d+\s*-\s*/, ''); };

  // Con un sitio elegido en «Dónde»: las que están fuera de él y cuyo ámbito lo incluye.
  // Cumplen los demás filtros, pero van aparte: que lo incluya no dice que trabajen allí.
  const beyond = function (except) {
    const where = filters.find(function (f) { return f.key === 'layer'; });
    const covers = scopes ? scopeOptions.indexOf(scopes.covers) : -1;
    if (!where || !where.active.size || covers === -1) return [];
    return matching(where, except).filter(function (i) {
      return !where.active.has(i.e.layer) && scopeOptions.indexOf(scopeOf(i.e)) >= covers;
    });
  };
  const beyondGroup = function () {
    const where = filters.find(function (f) { return f.key === 'layer'; });
    return { id: 'beyond', beyond: true, name: scopes.coversLabel, over: 'Fuera de ' + Array.from(where.active).map(where.name).join(', ') };
  };

  // En cada grupo salen solo las opciones que tienen fichas con lo elegido en los
  // demás, y su número. Lo marcado se queda siempre a la vista, para poder quitarlo.
  const paintOptions = function (f) {
    const counts = {};
    matching(f).forEach(function (item) {
      new Set(f.values(item.e)).forEach(function (v) { counts[v] = (counts[v] || 0) + 1; });
    });
    const q = f.search ? filterKey(f.search.value) : '';
    let any = false;
    f.box.querySelectorAll('label').forEach(function (l) {
      const c = l.querySelector('input');
      const n = counts[c.value] || 0;
      const useful = n > 0 || c.checked;
      any = any || useful;
      l.lastElementChild.textContent = n;
      l.hidden = !useful || (!!q && !c.checked && filterKey(l.children[1].textContent).indexOf(q) === -1);
    });
    f.box.hidden = !any;
  };

  const render = function () {
    shown = matching();
    filters.forEach(paintOptions);
    cache = {};
    arrange(map.getZoom());
    paintWide();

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
      if (listGroup && listGroup.beyond && listed().length) listGroup = beyondGroup();
      if (listGroup) { if (listed().length) paintList(); else closeList(); }
      else if (total) paintList();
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
  const addOptionSearch = function (f) {
    const title = f.title;
    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'mv-option-search';
    input.placeholder = 'Buscar en ' + title.toLowerCase() + '…';
    input.setAttribute('aria-label', input.placeholder.replace('…', ''));
    input.addEventListener('input', function () { paintOptions(f); });
    f.search = input;
    f.box.querySelector('fieldset').prepend(input);
  };

  // entries: [{ value, text, html }]. Solo entran las opciones que tiene alguna ficha.
  const addFilter = function (key, title, entries, values, open) {
    const known = new Set();
    all.forEach(function (item) { values(item.e).forEach(function (v) { known.add(v); }); });
    const used = entries.filter(function (x) { return known.has(x.value); });
    if (!used.length) return;

    const box = document.createElement('details');
    box.open = open;
    box.innerHTML = '<summary>' + esc(title) + '<span class="mv-badge" hidden></span></summary>' +
      '<fieldset aria-label="' + esc(title) + '">' + used.map(function (x) {
        return '<label><input type="checkbox" value="' + esc(x.value) + '"><span>' + x.html + '</span>' +
          '<span class="mv-n"></span></label>';
      }).join('') + '</fieldset>';
    const f = {
      key: key, title: title, box: box, active: new Set(), values: values, badge: box.querySelector('.mv-badge'),
      name: function (v) {
        const x = entries.find(function (y) { return y.value === v; });
        return x ? x.text : v;
      }
    };
    if (used.length > 12) addOptionSearch(f);
    box.addEventListener('change', function (ev) {
      if (ev.target.type !== 'checkbox') return;
      const input = ev.target;
      const groups = document.getElementById('mv-filter-groups');
      const top = input.getBoundingClientRect().top;
      if (input.checked) f.active.add(input.value);
      else {
        f.active.delete(input.value);
        // Si lo que sigue marcado en el grupo ya no da ninguna ficha, se quita también.
        if (f.active.size && matching(f).length && !matching().length) {
          f.active.clear();
          syncChecks();
        }
      }
      render();
      // Los grupos cambian de alto: lo que se acaba de pulsar no se mueve de sitio.
      if (input.offsetParent) groups.scrollTop += input.getBoundingClientRect().top - top;
      else if (box.offsetParent) box.querySelector('summary').focus();
      else filtersToggle.focus();
    });
    filters.push(f);
    document.getElementById('mv-filter-groups').appendChild(box);
    return f;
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

  // ---------- Añadir una actividad en un sitio ----------
  // Solo se ofrece a quien ha entrado en mi-ficha/ y puede anunciar; allí se
  // vuelve a comprobar. El punto elegido va en la dirección: ?punto=lat,lon.
  const addActivity = document.getElementById('mv-add-activity');
  const pick = document.getElementById('mv-pick');
  const canAnnounce = function () {
    try {
      return localStorage.getItem('av-actividades') === '1' &&
        !!localStorage.getItem('sb-' + new URL(cfg.supabaseUrl).hostname.split('.')[0] + '-auth-token');
    } catch (err) { return false; }
  };
  const setPicking = function (on) {
    if (on) closeAll();
    document.body.classList.toggle('mv-picking', on);
    pick.hidden = !on;
    addActivity.hidden = on;
    if (on) document.getElementById('mv-pick-text').focus(); else addActivity.focus();
  };
  const picked = function (latlng) {
    location.href = '../mi-ficha/?para=actividad&punto=' + latlng.lat.toFixed(5) + ',' + latlng.lng.toFixed(5);
  };
  if (!embedded && canAnnounce()) {
    addActivity.hidden = false;
    addActivity.addEventListener('click', function () { setPicking(true); });
    document.getElementById('mv-pick-cancel').addEventListener('click', function () { setPicking(false); });
    document.getElementById('mv-pick-center').addEventListener('click', function () { picked(map.getCenter()); });
    map.on('click', function (ev) { if (!pick.hidden) picked(ev.latlng.wrap()); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !pick.hidden) setPicking(false); });
    // Al volver atrás desde el formulario, el navegador puede recuperar la página tal como quedó.
    window.addEventListener('pageshow', function (ev) { if (ev.persisted && !pick.hidden) setPicking(false); });
  }

  searchInput.addEventListener('input', render);

  // Sin los límites el mapa funciona igual, así que no se les espera más de la cuenta.
  const loadLand = function () {
    if (!zones || !window.AVScope) return Promise.resolve([]);
    return Promise.race([
      loadZones().then(function (geo) { return geo.features; }),
      new Promise(function (done) { setTimeout(done, 2500, []); })
    ]).catch(function () { zoneData = null; return []; });
  };

  Promise.all([load(), loadLand(), window.AVFotos.lista]).then(function (loaded) {
    const res = loaded[0];
    const features = loaded[1];
    zoneFeatures = features;
    res.types.forEach(function (t) { types[t.slug] = t; });

    res.items.forEach(function (e) {
      if (typeof e.lat !== 'number' || typeof e.lon !== 'number') return;
      const marker = L.marker([e.lat, e.lon], { icon: markerIcon(e), title: e.name + (e.location_level === 'exact' ? '' : ' · punto aproximado') });
      if (window.AVPending) window.AVPending.decorateMarker(marker, e);
      const t = types[e.type] || {};
      const values = Object.keys(e.data || {}).map(function (k) { return [].concat(e.data[k]).join(' '); });
      const text = fold([e.name, t.label, e.locality, e.area].concat(values).join(' '));
      const item = { e: e, marker: marker, text: text };
      if (features.length && e.location_level !== 'region') {
        item.inTown = e.locality ? landOf(e, 'municipality', features) : null;
        item.inIsland = landOf(e, 'island', features);
      }
      setPlaces(item);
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
      // Al filtrar y al agrupar, Leaflet vuelve a crear el icono.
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
    if (scopes) {
      res.types.forEach(function (t) {
        (t.fields || []).forEach(function (f) {
          if (f.key === scopes.field && !scopeOptions.length) scopeOptions = f.options || [];
        });
      });
      const f = addFilter(SCOPE, scopes.label, scopeOptions.map(function (o) {
        return { value: o, text: scopeName(o), html: esc(scopeName(o)) };
      }), function (e) { return window.AVScope.within(scopeOf(e), scopeOptions, scopes.nestedFrom); }, true);
      if (f && scopes.note) f.box.querySelector('fieldset').insertAdjacentHTML('beforeend', '<p class="mv-note">' + esc(scopes.note) + '</p>');
    }
    render();

    // ?isla=…: desde el círculo de una isla en la portada.
    const isla = new URLSearchParams(location.search).get('isla');
    const chosen = isla && !embedded && groupsAt(1).find(function (g) { return g.place.id === isla; });
    if (chosen) openGroup(chosen, steps ? steps.island : firstZoom, true);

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

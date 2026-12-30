/*
 * ARCHIPIÉLAGO VIVO · ÁMBITO DE CADA FICHA
 * Dice qué zona del mapa corresponde a una ficha según su territorio:
 * el barrio (un círculo aproximado), el municipio, la comarca o la isla. Sale solo de lo que la ficha hace público; si el
 * territorio o el lugar son privados, no hay zona.
 */
(function (root) {
  'use strict';

  // «Las Palmas de Gran Canaria» y «Palmas de Gran Canaria, Las» son lo mismo.
  const SKIP = ['el', 'la', 'los', 'las', 'de', 'del', 'y'];
  const key = function (s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9]+/).filter(function (w) { return w && SKIP.indexOf(w) === -1; }).sort().join(' ');
  };

  // Otras formas de escribirlos → nombre en municipios.geojson.
  const ALIASES = {};
  [
    ['San Cristóbal de La Laguna', 'La Laguna'],
    ['Santa Cruz', 'Santa Cruz de Tenerife', 'Tenerife'],
    ['Santa Cruz', 'Santa Cruz de la Palma', 'La Palma'],
    ['Vilaflor de Chasna', 'Vilaflor'],
    ['La Victoria', 'La Victoria de Acentejo'],
    ['La Matanza', 'La Matanza de Acentejo'],
    ['Icod', 'Icod de los Vinos'],
    ['Granadilla', 'Granadilla de Abona'],
    ['San Miguel', 'San Miguel de Abona'],
    ['Las Palmas', 'Las Palmas de Gran Canaria'],
    ['Santa María de Guía de Gran Canaria', 'Santa María de Guía'],
    ['Guía', 'Santa María de Guía', 'Gran Canaria'],
    ['La Aldea', 'La Aldea de San Nicolás'],
    ['San Nicolás de Tolentino', 'La Aldea de San Nicolás'],
    ['Santa Lucía', 'Santa Lucía de Tirajana'],
    ['Valsequillo de Gran Canaria', 'Valsequillo'],
    ['San Mateo', 'Vega de San Mateo'],
    ['San Bartolomé', 'San Bartolomé de Tirajana', 'Gran Canaria'],
    ['Mazo', 'Villa de Mazo'],
    ['Fuencaliente de La Palma', 'Fuencaliente'],
    ['Los Llanos', 'Los Llanos de Aridane'],
    ['San Sebastián', 'San Sebastián de la Gomera'],
    ['El Pinar de El Hierro', 'El Pinar']
  ].forEach(function (a) { ALIASES[key(a[0]) + '|' + key(a[2])] = key(a[1]); });

  /**
   * item      ficha pública: { area, locality, lat, lon, location_level, data }
   * cfg       { field, levels: { 'valor del campo': { level, partial, radius } } }
   * features  zonas de municipios.geojson
   * Devuelve { circle: { lat, lon, radius } }, { feature, partial } o null.
   * El círculo solo sale si la ficha publica su punto exacto.
   */
  const zoneOf = function (item, cfg, features) {
    const rule = (cfg.levels || {})[(item.data || {})[cfg.field]];
    if (!rule || !item.area) return null;
    if (rule.radius && item.location_level === 'exact') {
      return { circle: { lat: item.lat, lon: item.lon, radius: rule.radius } };
    }
    const island = key(item.area);
    const find = function (level, match) {
      return features.find(function (f) { return f.properties.level === level && match(f.properties); });
    };
    let feature;
    if (rule.level === 'island') {
      feature = find('island', function (p) { return key(p.name) === island; });
    } else {
      const town = key(item.locality);
      if (!town) return null;
      const official = ALIASES[town + '|' + island] || ALIASES[town + '|'] || town;
      // La Graciosa pertenece a Teguise, que está en Lanzarote.
      const home = island === key('La Graciosa') ? key('Lanzarote') : island;
      feature = find('municipality', function (p) { return key(p.name) === official && key(p.island) === home; });
      // La comarca es la del municipio.
      if (feature && rule.level === 'comarca') {
        const own = feature.properties;
        feature = find('comarca', function (p) { return p.name === own.comarca && p.island === own.island; });
      }
    }
    return feature ? { feature: feature, partial: !!rule.partial } : null;
  };

  /**
   * Ámbitos en los que sale una ficha al filtrar: el suyo y, si es más amplio
   * que `from`, también los que incluye desde ahí («Macaronesia» sale en
   * «Isla»). Por debajo de `from` cada uno sale solo en el suyo.
   * options: los valores del campo, de menor a mayor.
   */
  const within = function (value, options, from) {
    const own = options.indexOf(value);
    if (own === -1) return [];
    const start = options.indexOf(from);
    return start === -1 || own <= start ? [value] : options.slice(start, own + 1);
  };

  root.AVScope = { zoneOf: zoneOf, within: within };
})(typeof window === 'undefined' ? globalThis : window);

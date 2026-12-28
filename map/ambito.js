/*
 * ARCHIPIÉLAGO VIVO · ÁMBITO DE CADA FICHA
 * Dice qué zona del mapa corresponde a una ficha según su territorio:
 * el municipio o la isla. Sale solo de lo que la ficha hace público; si el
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
   * item      ficha pública: { area, locality, data }
   * cfg       { field, levels: { 'valor del campo': { level, partial } } }
   * features  zonas de municipios.geojson
   * Devuelve { feature, partial } o null.
   */
  const zoneOf = function (item, cfg, features) {
    const rule = (cfg.levels || {})[(item.data || {})[cfg.field]];
    if (!rule || !item.area) return null;
    const island = key(item.area);
    let match;
    if (rule.level === 'island') {
      match = function (p) { return key(p.name) === island; };
    } else {
      const town = key(item.locality);
      if (!town) return null;
      const official = ALIASES[town + '|' + island] || ALIASES[town + '|'] || town;
      // La Graciosa pertenece a Teguise, que está en Lanzarote.
      const home = island === key('La Graciosa') ? key('Lanzarote') : island;
      match = function (p) { return key(p.name) === official && key(p.island) === home; };
    }
    const feature = features.find(function (f) {
      return f.properties.level === rule.level && match(f.properties);
    });
    return feature ? { feature: feature, partial: !!rule.partial } : null;
  };

  root.AVScope = { zoneOf: zoneOf };
})(typeof window === 'undefined' ? globalThis : window);

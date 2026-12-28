/*
 * Genera map/municipios.geojson: los 88 municipios de Canarias y las 8 islas.
 *
 * Los límites son los del Instituto Geográfico Nacional (CC BY 4.0), tomados
 * del paquete es-atlas, que los publica ya muy aligerados (se apartan de la costa hasta cerca de 1 km).
 * Sirven para situar una zona en el mapa, no como deslinde.
 *
 *   npm ci && npm run generar
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature, merge } from 'topojson-client';

const require = createRequire(import.meta.url);
const source = JSON.parse(readFileSync(require.resolve('es-atlas/es/municipalities.json'), 'utf8'));

// Rectángulo que contiene cada isla: [oeste, sur, este, norte].
const ISLANDS = {
  'El Hierro': [-18.3, 27.5, -17.8, 27.95],
  'La Gomera': [-17.45, 27.95, -17.0, 28.3],
  'La Palma': [-18.1, 28.4, -17.65, 28.95],
  'Tenerife': [-17.0, 27.95, -16.0, 28.7],
  'Gran Canaria': [-15.95, 27.65, -15.25, 28.25],
  'Fuerteventura': [-14.6, 28.0, -13.75, 28.8],
  'La Graciosa': [-13.56, 29.21, -13.44, 29.31],
  'Lanzarote': [-13.95, 28.8, -13.3, 29.5]
};
const MAIN = Object.keys(ISLANDS).filter((name) => name !== 'La Graciosa');

const boxOf = (ring) => ring.reduce(
  (b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)],
  [Infinity, Infinity, -Infinity, -Infinity]
);
// La primera isla cuyo rectángulo contiene el polígono entero.
const islandOf = (polygon, names = Object.keys(ISLANDS)) => {
  const p = boxOf(polygon[0]);
  return names.find((name) => {
    const b = ISLANDS[name];
    return p[0] >= b[0] && p[1] >= b[1] && p[2] <= b[2] && p[3] <= b[3];
  });
};

const canarias = source.objects.municipalities.geometries.filter((g) => /^(35|38)/.test(g.id));

const polygonsOf = (geometry) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);
const round = (n) => Math.round(n * 1e4) / 1e4;
const toFeature = (properties, polygons) => ({
  type: 'Feature',
  properties,
  geometry: {
    type: 'MultiPolygon',
    coordinates: polygons.map((rings) => rings.map((ring) => ring.map(([x, y]) => [round(x), round(y)])))
  }
});

const municipalities = canarias.map((g) => {
  const polygons = polygonsOf(feature(source, g).geometry);
  const island = islandOf(polygons[0], MAIN);
  if (!island) throw new Error('Municipio sin isla: ' + g.properties.name);
  return toFeature({ level: 'municipality', name: g.properties.name, island }, polygons);
}).sort((a, b) => a.properties.name.localeCompare(b.properties.name, 'es'));

const land = merge(source, canarias).coordinates;
const islands = Object.keys(ISLANDS).map((name) =>
  toFeature({ level: 'island', name }, land.filter((polygon) => islandOf(polygon) === name)));

const out = {
  type: 'FeatureCollection',
  license: 'Límites: © Instituto Geográfico Nacional de España, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Simplificados; sin valor de deslinde.',
  features: islands.concat(municipalities)
};
writeFileSync(new URL('../../map/municipios.geojson', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${municipalities.length} municipios y ${islands.length} islas`);

/*
 * Genera map/municipios.geojson: los 88 municipios de Canarias y las 8 islas.
 *
 * Parte de «Islas y municipios», del Gobierno de Canarias (GRAFCAN), CC BY 3.0 ES:
 * https://opendata.sitcan.es/upload/unidades-administrativas/gobcan_unidades-administrativas_municipios.geojson
 * El original pesa 47 MB y no se guarda aquí. Se aligera para situar una zona
 * en el mapa; no sirve como deslinde.
 *
 *   npm ci && npm run generar -- ruta/al/archivo.geojson
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { feature, merge } from 'topojson-client';
import { topology } from 'topojson-server';
import { filter, filterWeight, presimplify, simplify } from 'topojson-simplify';

const path = process.argv[2];
if (!path) throw new Error('Falta la ruta del GeoJSON original');
const source = JSON.parse(readFileSync(path, 'utf8'));

// En grados cuadrados; 1e-6 son unos 0,01 km².
const DETAIL = 2e-6;     // detalle que se quita de los bordes
const MIN_ISLET = 5e-6;  // los roques más pequeños no se dibujan

// Los municipios vecinos comparten borde: se simplifica una sola vez para los dos.
const full = presimplify(topology({ municipios: source }));
const detailed = simplify(full, DETAIL);
const topo = filter(detailed, filterWeight(detailed, MIN_ISLET));
const geometries = topo.objects.municipios.geometries;

const LOWER = new Set(['de', 'del', 'y']);
const titleCase = (s) => s.toLocaleLowerCase('es').split(' ')
  .map((w, i) => (i && LOWER.has(w) ? w : w[0].toLocaleUpperCase('es') + w.slice(1))).join(' ')
  .replace(/ de (La|Los) /g, (m) => m.toLowerCase());

const round = (n) => Math.round(n * 1e4) / 1e4;
const roundRing = (ring) => ring.map(([x, y]) => [round(x), round(y)])
  .filter((p, i, all) => !i || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
const toFeature = (properties, polygons) => ({
  type: 'Feature',
  properties,
  geometry: {
    type: 'MultiPolygon',
    coordinates: polygons
      .map((rings) => rings.map(roundRing).filter((ring) => ring.length > 3))
      .filter((rings) => rings.length)
  }
});

const municipalities = geometries.map((g) => {
  const { type, coordinates } = feature(topo, g).geometry;
  return toFeature(
    { level: 'municipality', name: titleCase(g.properties.nombre), island: titleCase(g.properties.isla) },
    type === 'Polygon' ? [coordinates] : coordinates
  );
}).sort((a, b) => a.properties.name.localeCompare(b.properties.name, 'es'));

// La Graciosa es parte de Teguise. Se reconoce por su posición: cabe en el
// rectángulo y, a diferencia de Montaña Clara, llega al sur de 29,25.
const isGraciosa = ([ring]) => ring.every(([x, y]) => x > -13.56 && x < -13.44 && y > 29.2 && y < 29.31) &&
  ring.some(([, y]) => y < 29.25);
const landOf = (island) => merge(topo, geometries.filter((g) => g.properties.isla === island)).coordinates;
const islands = [...new Set(geometries.map((g) => g.properties.isla))].flatMap((island) => {
  const land = landOf(island);
  const name = titleCase(island);
  if (name !== 'Lanzarote') return [toFeature({ level: 'island', name }, land)];
  return [
    toFeature({ level: 'island', name }, land.filter((p) => !isGraciosa(p))),
    toFeature({ level: 'island', name: 'La Graciosa' }, land.filter(isGraciosa))
  ];
}).sort((a, b) => a.properties.name.localeCompare(b.properties.name, 'es'));

const out = {
  type: 'FeatureCollection',
  license: 'Fuente: Gobierno de Canarias, «Islas y municipios» (GRAFCAN), CC BY 3.0 ES (https://creativecommons.org/licenses/by/3.0/es/). ' +
    'Última actualización según datos.gob.es: 14/06/2021. Bordes simplificados; sin carácter oficial.',
  features: islands.concat(municipalities)
};
writeFileSync(new URL('../../map/municipios.geojson', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${municipalities.length} municipios y ${islands.length} islas`);

#!/usr/bin/env node
/*
 * MAPA VIVO · EXPORTA LOS DATOS PÚBLICOS A ARCHIVOS ESTÁTICOS
 *
 * Genera, a partir de la vista public_entities de Supabase:
 *   <out>/entities.json          catálogo (compatible con schema_version 1 del sistema anterior)
 *   <out>/<capa>.geojson         una capa GeoJSON por cada valor de locations.layer
 *   <out>/all.geojson            todo junto
 *
 * Pensado para el repo de datos (GitHub Pages): sustituye a la descarga
 * desde Apps Script en .github/workflows/update-map.yml. Solo usa la
 * clave anon, que es pública.
 *
 *   SUPABASE_URL=… SUPABASE_ANON_KEY=… node scripts/export-public-data.mjs --out map --map-url https://example.org/mapa/
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i === -1 ? d : args[i + 1]; };
const OUT = opt('out', 'map');
const MAP_URL = opt('map-url', '');
const BUCKET = opt('bucket', 'entity-images');
const NAME = opt('source-name', 'Mapa Vivo');
const { SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('Faltan SUPABASE_URL y SUPABASE_ANON_KEY');
  process.exit(1);
}

const headers = { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY };
const get = async (p) => {
  const r = await fetch(SUPABASE_URL + p, { headers });
  if (!r.ok) throw new Error(`${p} → ${r.status} ${await r.text()}`);
  return r.json();
};

const rows = await get('/rest/v1/public_entities?select=*&order=entity_id');
const media = await get('/rest/v1/entity_media?select=entity_id,url,relation_type,is_primary').catch(() => []);
const layers = [...new Set((await get('/rest/v1/locations?select=layer')).map((l) => l.layer))];

const imageUrl = (img) => !img ? '' : /^https?:\/\//.test(img) ? img
  : `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${img}`;

const mediaBy = new Map();
for (const m of media) {
  if (!mediaBy.has(m.entity_id)) mediaBy.set(m.entity_id, []);
  mediaBy.get(m.entity_id).push({ url: m.url, relation_type: m.relation_type, is_primary: m.is_primary });
}

const generated_at = new Date().toISOString();
fs.mkdirSync(OUT, { recursive: true });

const entities = rows.map((e) => ({
  entity_id: e.entity_id,
  name: e.name,
  map_url: MAP_URL ? `${MAP_URL}?entity=${e.entity_id}` : '',
  island: e.island || '',
  municipality: e.municipality || '',
  layer: e.layer,
  img: imageUrl(e.img),
  status: 'Activo',
  verification_status: e.verification_status,
  media: mediaBy.get(e.entity_id) || (e.video ? [{ url: e.video, relation_type: 'map_profile', is_primary: true }] : []),
  source_updated_at: e.updated_at
}));
fs.writeFileSync(path.join(OUT, 'entities.json'),
  JSON.stringify({ schema_version: 1, generated_at, source: NAME, entities }, null, 2) + '\n');

const feature = (e) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
  properties: { ...e, img: imageUrl(e.img), lat: undefined, lon: undefined }
});
const write = (name, list) => fs.writeFileSync(path.join(OUT, name + '.geojson'),
  JSON.stringify({ type: 'FeatureCollection', generated_at, features: list.filter((e) => e.lat != null).map(feature) }, null, 2) + '\n');

for (const layer of layers) write(layer, rows.filter((e) => e.layer === layer));
write('all', rows);

console.log(`Exportadas ${rows.length} entidades en ${layers.length} capas → ${OUT}/`);

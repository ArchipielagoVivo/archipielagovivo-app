#!/usr/bin/env node
/*
 * ARCHIPIÉLAGO VIVO · EXPORTA LOS DATOS PÚBLICOS A ARCHIVOS ESTÁTICOS
 *
 * A partir de item_types y public_items de Supabase genera:
 *   <out>/items.json            { types, items }  (el mapa lo puede leer con map.dataUrl)
 *   <out>/all.geojson           todo
 *   <out>/layer-<capa>.geojson  una capa por cada valor de locations.layer
 *   <out>/type-<tipo>.geojson   una capa por tipo
 *
 * Útil para servir el mapa sin depender de Supabase en cada visita, o
 * para que otras webs lean los datos. Solo usa la clave anon (pública).
 *
 *   SUPABASE_URL=… SUPABASE_ANON_KEY=… node scripts/export-public-data.mjs --out public-data
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i === -1 ? d : args[i + 1]; };
const OUT = opt('out', 'public-data');
const BUCKET = opt('bucket', 'item-images');
const { SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('Faltan SUPABASE_URL y SUPABASE_ANON_KEY');
  process.exit(1);
}

const headers = { apikey: SUPABASE_ANON_KEY,
  ...(/^eyJ/.test(SUPABASE_ANON_KEY) ? { Authorization: 'Bearer ' + SUPABASE_ANON_KEY } : {}) };
const get = async (p) => {
  const r = await fetch(SUPABASE_URL + '/rest/v1/' + p, { headers });
  if (!r.ok) throw new Error(`${p} → ${r.status} ${await r.text()}`);
  return r.json();
};

const types = await get('item_types?select=slug,label,label_plural,icon,color,sort,fields&visibility=eq.public&order=sort');
const items = await get('public_items?select=*&order=id');

const imageUrl = (img) => !img ? null : /^https?:\/\//.test(img) ? img
  : `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${img}`;

// Imagen absoluta: así los archivos sirven desde cualquier sitio.
const rows = items.map((e) => ({ ...e, img: imageUrl(e.img) }));
const generated_at = new Date().toISOString();
const safe = (s) => String(s).replace(/[^a-z0-9_-]/gi, '_');

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'items.json'),
  JSON.stringify({ schema_version: 2, generated_at, types, items: rows }, null, 2) + '\n');

const geojson = (list) => JSON.stringify({
  type: 'FeatureCollection',
  generated_at,
  features: list.filter((e) => e.lat != null && e.lon != null).map(({ lat, lon, ...props }) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: props
  }))
}, null, 2) + '\n';

fs.writeFileSync(path.join(OUT, 'all.geojson'), geojson(rows));
for (const layer of new Set(rows.map((e) => e.layer).filter(Boolean))) {
  fs.writeFileSync(path.join(OUT, `layer-${safe(layer)}.geojson`), geojson(rows.filter((e) => e.layer === layer)));
}
for (const t of types) {
  fs.writeFileSync(path.join(OUT, `type-${safe(t.slug)}.geojson`), geojson(rows.filter((e) => e.type === t.slug)));
}

console.log(`Exportados ${rows.length} elementos de ${types.length} tipos → ${OUT}/`);

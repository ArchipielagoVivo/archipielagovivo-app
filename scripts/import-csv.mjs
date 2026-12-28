#!/usr/bin/env node
/*
 * ARCHIPIÉLAGO VIVO · IMPORTAR ELEMENTOS DESDE UN CSV
 *
 * Sirve para cargar de golpe elementos de un tipo: puntos de recogida, fuentes,
 * herramientas, iniciativas… Cada fila del CSV es un elemento del tipo
 * indicado. Columnas reconocidas:
 *   id                 (opcional) para poder repetir la importación sin duplicar
 *   name | nombre      obligatoria
 *   lat, lon           (opcional) punto exacto
 *   location | ubicacion   texto que coincide con una ubicación del panel
 *   img | imagen       URL de la imagen
 *   verified | verificado  sí/no
 *   cualquier otra     se guarda en data si coincide con la clave de un campo del tipo
 *
 * Ensayo (no escribe nada):
 *   node scripts/import-csv.mjs --type punto-recogida --file puntos.csv --dry-run
 * Importación real (clave service_role solo en tu ordenador):
 *   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/import-csv.mjs --type punto-recogida --file puntos.csv
 *
 * Por defecto entra todo como «pendiente de verificar» y con
 * consentimiento de publicación registrado como importación. Sin dependencias: Node 18+.
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); if (i === -1) return d; const v = args[i + 1]; return v && !v.startsWith('--') ? v : true; };
const TYPE = opt('type');
const FILE = opt('file');
const DRY = !!opt('dry-run', false);
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: KEY } = process.env;

if (!TYPE || !FILE) { console.error('Uso: --type <tipo> --file <archivo.csv> [--dry-run]'); process.exit(1); }
if (!SUPABASE_URL || !KEY) { console.error('Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (también para el ensayo: lee los tipos y ubicaciones).'); process.exit(1); }

function parseCsv(text) {
  const rows = []; let row = [], field = '', q = false;
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((v) => v.trim() !== ''));
  const keys = head.map((h) => h.trim().replace(/^﻿/, ''));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const truthy = (v) => /^(s[ií]|yes|true|verdadero|1|x)$/i.test(String(v ?? '').trim());
const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : null; };

async function rest(method, p, body, headers = {}) {
  const r = await fetch(SUPABASE_URL + '/rest/v1/' + p, {
    method, headers: { apikey: KEY, ...(/^eyJ/.test(KEY) ? { Authorization: 'Bearer ' + KEY } : {}), 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}

const [type] = await rest('GET', `item_types?slug=eq.${encodeURIComponent(TYPE)}&select=*`);
if (!type) { console.error(`No existe el tipo «${TYPE}». Créalo antes en el panel (pestaña Tipos).`); process.exit(1); }
const locations = await rest('GET', 'locations?select=id,label,label_key,area,locality,is_default');
const def = locations.find((l) => l.is_default);

const rows = parseCsv(fs.readFileSync(FILE, 'utf8'));
const warnings = [];
const fieldsByKey = new Map(type.fields.map((f) => [f.key, f]));

const items = rows.map((r, n) => {
  const name = r.name || r.nombre;
  if (!name) { warnings.push(`Fila ${n + 2}: sin nombre, se omite`); return null; }
  const locText = r.location || r.ubicacion || r['ubicación'] || '';
  const loc = locations.find((l) => l.label_key === fold(locText)) || def || null;
  if (locText && loc === def) warnings.push(`Fila ${n + 2} (${name}): ubicación «${locText}» no encontrada`);

  const data = {};
  for (const [k, raw] of Object.entries(r)) {
    const f = fieldsByKey.get(k);
    if (!f || raw === '') continue;
    if (f.type === 'multiselect') data[k] = raw.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
    else if (f.type === 'number') data[k] = num(raw);
    else if (f.type === 'boolean') data[k] = truthy(raw);
    else data[k] = raw;
  }
  for (const f of type.fields) if (f.required && data[f.key] === undefined) warnings.push(`Fila ${n + 2} (${name}): falta «${f.label}»`);

  const item = {
    type: type.slug, name,
    location_id: loc?.id ?? null, location_text: locText || null, area: loc?.area ?? null, locality: loc?.locality ?? null,
    lat: num(r.lat), lon: num(r.lon), img: r.img || r.imagen || null, data,
    verification_status: truthy(r.verified || r.verificado) ? 'verified' : 'pending',
    source: 'import', source_reference: FILE.split('/').pop()
  };
  if (r.id) item.id = r.id.toUpperCase();
  return item;
}).filter(Boolean);

const unknown = Object.keys(rows[0] || {}).filter((k) => !fieldsByKey.has(k) &&
  !['id', 'name', 'nombre', 'lat', 'lon', 'location', 'ubicacion', 'ubicación', 'img', 'imagen', 'verified', 'verificado'].includes(k));
console.log(`Tipo: ${type.label} · filas: ${rows.length} · a importar: ${items.length}`);
if (unknown.length) console.log(`Columnas que no son campos del tipo (se ignoran): ${unknown.join(', ')}`);
if (warnings.length) console.log('Avisos:\n- ' + warnings.join('\n- '));

if (DRY) { console.log('\nEnsayo: nada se ha escrito.'); console.log(JSON.stringify(items.slice(0, 3), null, 2)); process.exit(0); }

let done = 0;
for (let i = 0; i < items.length; i += 200) {
  const part = items.slice(i, i + 200);
  const withId = part.filter((x) => x.id);
  const noId = part.filter((x) => !x.id);
  const saved = [];
  if (withId.length) saved.push(...await rest('POST', 'items?on_conflict=id', withId, { Prefer: 'resolution=merge-duplicates,return=representation' }));
  if (noId.length) saved.push(...await rest('POST', 'items', noId, { Prefer: 'return=representation' }));
  if (type.requires_publication_consent) {
    await rest('POST', 'consents', saved.map((s) => ({
      item_id: s.id, purpose: 'publication', status: 'granted', source: 'import',
      source_reference: FILE.split('/').pop(), notes: 'Importación CSV'
    })), { Prefer: 'return=minimal' });
  }
  done += saved.length;
}
console.log(`Hecho: ${done} elementos.`);

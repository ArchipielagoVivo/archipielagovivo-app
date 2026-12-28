#!/usr/bin/env node
/*
 * ARCHIPIÉLAGO VIVO · MIGRACIÓN DESDE LA GOOGLE SHEET A SUPABASE
 * Convierte cada fila de «data» en un elemento de tipo «persona» o
 * «entidad» (ver types.sql) conservando su ID.
 *
 * 1. En Google Sheets: Archivo → Descargar → CSV de cada hoja:
 *      data            → data.csv
 *      _locations      → _locations.csv
 *      _consents       → _consents.csv   (opcional)
 * 2. (Opcional) Clona el repo de imágenes, p. ej. tu repositorio de imágenes.
 * 3. Ejecuta primero en seco para revisar:
 *      node scripts/migrate-from-sheets.mjs --dir ./export --img-dir ../img --dry-run
 *    y después de verdad:
 *      SUPABASE_URL=https://xxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
 *      node scripts/migrate-from-sheets.mjs --dir ./export --img-dir ../img
 *
 * Es idempotente: se puede repetir; actualiza por entity_id y por nombre
 * de ubicación. La clave service_role NUNCA debe subirse al repositorio.
 *
 * Sin dependencias: Node 18+.
 */
import fs from 'node:fs';
import path from 'node:path';

// ---------- Argumentos ----------
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  const v = args[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const DIR = opt('dir', './export');
const IMG_DIR = opt('img-dir', null);
const DRY = !!opt('dry-run', false);
const DEFAULT_LOCATION = opt('default-location', null); // nombre de la ubicación general (región)
const BUCKET = opt('bucket', 'item-images');
const SUPABASE_URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!DRY && (!SUPABASE_URL || !KEY)) {
  console.error('Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (o usa --dry-run).');
  process.exit(1);
}

// ---------- CSV (RFC 4180) ----------
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((v) => v.trim() !== ''));
  const keys = head.map((h) => h.trim().replace(/^﻿/, ''));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const readCsv = (name, required = true) => {
  const file = path.join(DIR, name);
  if (!fs.existsSync(file)) {
    if (required) { console.error('No encuentro ' + file); process.exit(1); }
    return null;
  }
  return parseCsv(fs.readFileSync(file, 'utf8'));
};

// ---------- Utilidades ----------
const truthy = (v) => /^(s[ií]|si|yes|true|verdadero|1|x|✓|ok)$/i.test(String(v ?? '').trim());
const nn = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());
const num = (v) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};
const key = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const slug = (s) => key(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const date = (v) => {
  if (!nn(v)) return null;
  // Hoja en español: dd/mm/aaaa hh:mm:ss (se interpreta antes que el formato EE. UU.)
  const m = String(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0))).toISOString();
  const d = new Date(v);
  return isNaN(d) ? null : d.toISOString();
};

async function rest(method, pathname, body, headers = {}) {
  const res = await fetch(SUPABASE_URL + pathname, {
    method,
    headers: { apikey: KEY, ...(/^eyJ/.test(KEY) ? { Authorization: 'Bearer ' + KEY } : {}), 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${pathname} → ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// ---------- 1. Ubicaciones ----------
const locRows = readCsv('_locations.csv');
const defaultKey = key(DEFAULT_LOCATION || '');
let defaultLayer = null;

const locations = locRows.map((r) => {
  const label = nn(r._location_label) || nn(r.label) || [r.municipality, r.island].filter(Boolean).join(', ');
  const island = nn(r.island);
  const municipality = nn(r.municipality);
  const isDefault = defaultKey ? key(label) === defaultKey : (!island && !municipality);
  const level = isDefault ? 'region' : municipality ? 'locality' : 'area';
  return {
    label,
    area: island && key(island) !== key(label) || level === 'area' ? island || label : island,
    locality: municipality,
    layer: nn(r.layer) || (island ? slug(island) : slug(label)),
    level,
    lat: num(r.lat),
    lon: num(r.lon),
    is_default: isDefault
  };
}).filter((l) => l.label && l.lat !== null && l.lon !== null);

// Solo puede haber una ubicación por defecto.
const defaults = locations.filter((l) => l.is_default);
defaults.slice(1).forEach((l) => { l.is_default = false; l.level = 'area'; });
if (!defaults.length) console.warn('⚠ Ninguna ubicación por defecto. Usa --default-location "Nombre".');
else defaultLayer = defaults[0].layer;

// ---------- 2. Entidades ----------
const dataRows = readCsv('data.csv');
const FIELDS = ['format', 'category', 'tags', 'mission', 'description', 'activity', 'audience',
  'territory', 'founded', 'needs', 'offers', 'license', 'url', 'email', 'phone', 'video',
  'instagram', 'facebook', 'bsky', 'linkedin', 'github', 'mastodon', 'pixelfed', 'telegram',
  'threads', 'tiktok', 'whatsapp', 'x', 'youtube'];
const PRIVATE_FIELDS = ['name', ...FIELDS, 'img'];
const MULTI = ['category', 'activity', 'audience', 'needs', 'offers']; // multiselect en types.sql
const CONSENTS = ['publication', 'accuracy', 'contact', 'whatsapp', 'newsletter', 'youtube'];

const findLocation = (island, municipality) => {
  const k = key(municipality), ki = key(island);
  return locations.find((l) => k && key(l.locality || l.label) === k && (!ki || key(l.area) === ki))
      || locations.find((l) => k && key(l.label) === k)
      || locations.find((l) => ki && l.level === 'area' && key(l.label) === ki)
      || locations.find((l) => l.is_default) || null;
};

const images = [];
const warnings = [];

const entities = dataRows.filter((r) => nn(r.entity_id) && nn(r.name)).map((r) => {
  const id = r.entity_id.trim().toUpperCase();
  const loc = findLocation(r.island, r.municipality);
  const priv = PRIVATE_FIELDS.filter((f) => truthy(r[f + '_private']));
  if (truthy(r.location_private)) priv.push('location');

  const verified = truthy(r.verified);
  const active = key(r.status) === 'activo' || key(r.status) === 'active' || !nn(r.status);

  let lat = num(r.lat), lon = num(r.lon);
  // Si coincide con la ubicación general, no se guarda: así el mapa lo dispersa.
  if (loc && lat !== null && Math.abs(lat - loc.lat) < 1e-6 && Math.abs(lon - loc.lon) < 1e-6) { lat = null; lon = null; }

  // Imagen: si existe en el repo local de imágenes, se sube a Storage.
  let img = nn(r.img);
  if (IMG_DIR) {
    for (const ext of ['webp', 'png', 'jpg', 'jpeg']) {
      const local = path.join(IMG_DIR, id, 'logo.' + ext);
      if (fs.existsSync(local)) {
        const target = `${id}/logo.${ext === 'jpeg' ? 'jpg' : ext}`;
        images.push({ local, target, type: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg' });
        img = target;
        break;
      }
    }
  }

  const data = Object.fromEntries(FIELDS.map((f) => [f, nn(r[f])]).filter(([, v]) => v !== null));
  // En la hoja, las respuestas de varias opciones son texto separado por comas.
  for (const k of MULTI) if (data[k]) data[k] = data[k].split(/\s*[,;]\s*/).filter(Boolean);
  if (nn(r.name_individual)) data.name_individual = nn(r.name_individual);
  const type = /persona|individual|person/i.test(r.registration_type || '') ? 'persona' : 'entidad';

  const e = {
    id,
    type,
    name: nn(r.name),
    location_id_label: loc ? loc.label : null, // se resuelve a id más abajo
    location_text: [nn(r.municipality), nn(r.island)].filter(Boolean).join(', ') || null,
    area: nn(r.island) || loc?.area || null,
    locality: nn(r.municipality) || loc?.locality || null,
    lat, lon,
    img,
    data,
    private_fields: [...new Set(priv)].filter((k) => k !== 'name'),
    status: active ? 'active' : 'hidden',
    verification_status: verified ? 'verified' : 'pending',
    verified_at: verified ? date(r.date_revised) || date(r.date_created) : null,
    source: nn(r.source) || 'import',
    source_reference: nn(r.source_reference),
    contributor_name: nn(r.contributor_creator),
    contributor_email: nn(r.contributor_email),
    created_at: date(r.date_created) || new Date().toISOString(),
    updated_at: date(r.date_revised) || date(r.date_created) || new Date().toISOString(),
    content_updated_at: date(r.date_revised) || date(r.date_created) || new Date().toISOString()
  };
  if (truthy(r.name_private)) warnings.push(`${id} ${e.name}: tenía el nombre marcado como privado; el nombre siempre se publica (revisar)`);
  if (!loc) warnings.push(`${id} ${e.name}: sin ubicación reconocible (${e.location_text || 'vacía'})`);
  else if (loc.is_default && e.location_text) warnings.push(`${id} ${e.name}: "${e.location_text}" no está en _locations; va a "${loc.label}"`);
  return { e, raw: r };
});

// ---------- 3. Consentimientos ----------
const consentRows = readCsv('_consents.csv', false);
const ids = new Set(entities.map(({ e }) => e.id));
let consents = [];

if (consentRows) {
  consents = consentRows.filter((c) => ids.has(String(c.entity_id).trim().toUpperCase())).map((c) => ({
    item_id: c.entity_id.trim().toUpperCase(),
    purpose: nn(c.purpose) || 'publication',
    status: ['granted', 'denied', 'withdrawn'].includes(key(c.status)) ? key(c.status) : 'unknown',
    consent_version: nn(c.consent_version),
    consent_text: nn(c.consent_text),
    source: nn(c.source) || 'import',
    source_reference: nn(c.source_reference),
    recorded_by: nn(c.recorded_by),
    notes: nn(c.notes),
    granted_at: date(c.granted_at) || new Date().toISOString(),
    withdrawn_at: date(c.withdrawn_at)
  }));
} else {
  for (const { e, raw } of entities) {
    for (const p of CONSENTS) {
      const v = raw['consent_' + p];
      if (!nn(v)) continue;
      consents.push({
        item_id: e.id, purpose: p, status: truthy(v) ? 'granted' : 'denied',
        source: 'import', notes: 'Columna consent_' + p + ' de la hoja data', granted_at: e.created_at
      });
    }
  }
}

// Entidades que ya eran públicas sin consentimiento registrado: se conserva
// su publicación dejando constancia del origen.
for (const { e } of entities) {
  const has = consents.some((c) => c.item_id === e.id && c.purpose === 'publication' && c.status === 'granted');
  if (!has && e.status === 'active' && e.verification_status === 'verified') {
    consents.push({
      item_id: e.id, purpose: 'publication', status: 'granted', source: 'import',
      notes: 'Ya estaba publicada en el sistema anterior; sin registro de consentimiento', granted_at: e.created_at
    });
    warnings.push(`${e.id} ${e.name}: publicada sin consentimiento registrado (se mantiene, revisar)`);
  }
}

// ---------- Resumen ----------
const count = (f) => entities.filter(({ e }) => f(e)).length;
console.log(`Ubicaciones: ${locations.length} (por defecto: ${defaults[0]?.label || 'ninguna'})`);
console.log(`Elementos: ${entities.length} (personas ${count((e) => e.type === 'persona')}, entidades ${count((e) => e.type === 'entidad')}) · verificadas ${count((e) => e.verification_status === 'verified')} · pendientes ${count((e) => e.verification_status === 'pending')} · ocultas ${count((e) => e.status !== 'active')}`);
console.log(`Consentimientos: ${consents.length}`);
console.log(`Imágenes a subir: ${images.length}`);
console.log(`Capas: ${[...new Set(locations.map((l) => l.layer))].join(', ')}`);
if (warnings.length) console.log('\nAvisos:\n- ' + warnings.join('\n- '));

if (DRY) {
  const out = path.join(DIR, 'migration-preview.json');
  fs.writeFileSync(out, JSON.stringify({ locations, items: entities.map(({ e }) => e), consents, images }, null, 2));
  console.log(`\nEnsayo: nada se ha escrito en Supabase. Vista previa en ${out}`);
  process.exit(0);
}

// ---------- Escritura ----------
console.log('\nEscribiendo en Supabase…');
if (locations.some((l) => l.is_default)) {
  await rest('PATCH', '/rest/v1/locations?is_default=is.true', { is_default: false }, { Prefer: 'return=minimal' });
}
for (const part of chunk(locations, 200)) {
  await rest('POST', '/rest/v1/locations?on_conflict=label_key', part, { Prefer: 'resolution=merge-duplicates,return=minimal' });
}
const dbLocs = await rest('GET', '/rest/v1/locations?select=id,label');
const locId = new Map(dbLocs.map((l) => [key(l.label), l.id]));

const rows = entities.map(({ e }) => {
  const { location_id_label, ...rest } = e;
  return { ...rest, location_id: location_id_label ? locId.get(key(location_id_label)) ?? null : null };
});
for (const part of chunk(rows, 200)) {
  await rest('POST', '/rest/v1/items?on_conflict=id', part, { Prefer: 'resolution=merge-duplicates,return=minimal' });
}

// Consentimientos: se reemplazan los importados para que repetir no duplique.
for (const part of chunk([...ids], 100)) {
  await rest('DELETE', `/rest/v1/consents?source=eq.import&item_id=in.(${part.join(',')})`, undefined, { Prefer: 'return=minimal' });
}
for (const part of chunk(consents, 500)) {
  await rest('POST', '/rest/v1/consents', part, { Prefer: 'return=minimal' });
}

let uploaded = 0;
for (const img of images) {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${img.target}`, {
    method: 'POST',
    headers: { apikey: KEY, ...(/^eyJ/.test(KEY) ? { Authorization: 'Bearer ' + KEY } : {}), 'Content-Type': img.type, 'x-upsert': 'true' },
    body: fs.readFileSync(img.local)
  });
  if (res.ok) uploaded++;
  else console.warn(`⚠ Imagen ${img.target}: ${res.status} ${await res.text()}`);
}

console.log(`Hecho. ${rows.length} elementos, ${locations.length} ubicaciones, ${consents.length} consentimientos, ${uploaded} imágenes.`);

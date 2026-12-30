/*
 * ARCHIPIÉLAGO VIVO · PANEL · DE LA HOJA DE GOOGLE A LAS FICHAS
 * Convierte las hojas data, _locations, _consents, _manual, _gdpr y
 * form_responses en lo que espera import_items. No escribe nada.
 *
 * Una ficha sin verificar entra como cualquier inscripción: visible con la
 * marca de pendiente y en «Por verificar». Sin permiso de publicación o
 * inactiva, entra oculta.
 */
import { linkProblems } from './links.js';

const FIELDS = ['format', 'category', 'tags', 'mission', 'description', 'activity', 'audience',
  'territory', 'founded', 'needs', 'offers', 'license', 'url', 'email', 'phone', 'video',
  'instagram', 'facebook', 'bsky', 'linkedin', 'github', 'mastodon', 'pixelfed', 'telegram',
  'threads', 'tiktok', 'whatsapp', 'x', 'youtube'];
const CONSENTS = ['publication', 'accuracy', 'contact', 'whatsapp', 'telegram', 'newsletter', 'youtube'];
const HIDDEN_NAME = 'Iniciativa de Archipiélago Vivo'; // como en el mapa anterior
const TIME_ZONE = 'Atlantic/Canary';

const text = (v) => String(v ?? '').trim() || null;
export const key = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const slug = (v) => key(v).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const yes = (v) => /^(true|1|si|yes|si,.*)$/.test(key(v));
const flagged = (v) => yes(v) || /^(private|privado)$/.test(key(v));
const number = (v) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return text(v) !== null && Number.isFinite(n) ? n : null;
};

// Hora de Canarias → instante.
function canaryTime(y, mo, d, h = 0, mi = 0, s = 0) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric'
  }).formatToParts(new Date(wall)).map((p) => [p.type, Number(p.value)]));
  const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return new Date(wall - (shown - wall)).toISOString();
}

const serialParts = (n) => {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400) * 1000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()];
};

// Fecha de la hoja: número de serie, dd/mm/aaaa hh:mm:ss o ISO.
export function sheetDate(v) {
  const t = text(v);
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) {
    const n = Number(t);
    return n > 20000 && n < 80000 ? canaryTime(...serialParts(n)) : null;
  }
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return Number(m[2]) > 12 ? null : canaryTime(+m[3], +m[2], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (!/^\d{4}-\d{2}-\d{2}/.test(t)) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const toRecords = (rows) => {
  if (!rows?.length) return [];
  const head = rows[0].map((h) => String(h).trim());
  return rows.slice(1).filter((r) => r.some((v) => text(v)))
    .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']).filter(([h]) => h)));
};

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

// Nuestra opción para un valor de la hoja. Solo corrige erratas claras.
export function matchOption(value, options) {
  const k = key(value);
  const exact = options.find((o) => key(o) === k);
  if (exact) return { value: exact };
  const near = k.length < 7 ? [] : options.filter((o) => editDistance(k, key(o)) <= 1);
  return near.length === 1 ? { value: near[0], fixed: true } : { value, unknown: true };
}

function mapLocations(records) {
  return records.map((r) => {
    const kind = key(r._type);
    const locality = text(r._municipalities);
    const area = text(r._islands);
    // La hoja llama a la isla «Tenerife (Sin Municipio)»; aquí es «Tenerife».
    const label = locality ? text(r._location_label) : area;
    if (!label || !area || kind === 'archipelago') return null; // «Canarias» ya existe
    const row = {
      label, area, locality, layer: slug(area), level: locality ? 'locality' : 'area',
      lat: number(r._lat), lon: number(r._lon)
    };
    return row.lat === null || row.lon === null ? null : row;
  }).filter(Boolean);
}

function findLocation(r, locations) {
  const island = key(r.island), town = key(r.municipality);
  const inIsland = (l) => !island || key(l.area) === island;
  if (town) {
    const hit = locations.find((l) => l.level === 'locality' && inIsland(l) && (key(l.locality) === town || key(l.label) === town));
    if (hit) return hit;
  } else if (island) {
    const hit = locations.find((l) => l.level !== 'locality' && key(l.label) === island);
    if (hit) return hit;
  }
  return null;
}

function mapConsents(r, history, notes, created, videoAnswer) {
  const out = history.map((c) => {
    const status = ['granted', 'denied', 'withdrawn'].includes(key(c.status)) ? key(c.status) : 'unknown';
    const withdrawn = sheetDate(c.withdrawn_at);
    return {
      purpose: key(c.purpose), status: status === 'granted' && withdrawn ? 'withdrawn' : status,
      consent_version: text(c.consent_version), consent_text: text(c.consent_text),
      source: text(c.source), source_reference: text(c.source_reference),
      recorded_by: text(c.recorded_by), notes: text(c.notes),
      granted_at: sheetDate(c.granted_at), withdrawn_at: withdrawn
    };
  }).filter((c) => /^[a-z0-9_]{1,40}$/.test(c.purpose));

  // _consents guardaba a veces solo la pregunta; la respuesta dice para qué es.
  for (const c of out) {
    if (c.purpose === 'youtube' && c.status === 'granted' && yes(videoAnswer) && !c.consent_text?.includes(videoAnswer)) {
      c.consent_text = [c.consent_text, 'Respuesta afirmativa: ' + videoAnswer].filter(Boolean).join('\n');
    }
  }

  // Manda la columna de data, que es lo que decide hoy si algo se publica.
  for (const purpose of CONSENTS) {
    const value = r['consent_' + purpose];
    const active = out.filter((c) => c.purpose === purpose && c.status === 'granted');
    if (yes(value) && !active.length) {
      out.push({ purpose, status: 'granted', source: 'import', granted_at: created,
        notes: 'Constaba como «Sí» en la hoja, sin el texto aceptado' });
    } else if (!yes(value) && active.length) {
      for (const c of active) {
        c.status = 'withdrawn';
        c.withdrawn_at = new Date().toISOString();
        c.notes = [c.notes, 'En la hoja ya no constaba como «Sí»'].filter(Boolean).join(' · ');
      }
      notes.push(`El permiso «${purpose}» no estaba vigente en la hoja: entra como retirado.`);
    }
  }
  return out;
}

/*
 * sheets: lo que devuelve readXlsx. types y dbLocations: filas de la base.
 * → { items, locations, notes: Map(id → [texto]), skip: Map(id → motivo), general: [texto] }
 * skip: fichas que no se traen salvo que alguien las marque.
 */
export function mapWorkbook(sheets, types, dbLocations) {
  if (!sheets.data) throw new Error('El archivo no tiene la hoja «data». Descarguen la hoja completa: Archivo → Descargar → Microsoft Excel (.xlsx).');
  const records = toRecords(sheets.data);
  const required = ['entity_id', 'name', 'status', 'verified', 'consent_publication', 'location_private', 'island',
    ...FIELDS.filter((f) => f !== 'license').map((f) => f + '_private'), 'img_private', 'name_private'];
  const missing = required.filter((h) => !sheets.data[0]?.some((x) => String(x).trim() === h));
  // Sin una columna de privacidad no se sabría qué hay que ocultar.
  if (missing.length) throw new Error('Faltan columnas en la hoja «data»: ' + missing.join(', '));

  const newLocations = mapLocations(toRecords(sheets._locations));
  const known = new Set(dbLocations.map((l) => key(l.label)));
  const locations = newLocations.filter((l) => !known.has(key(l.label)));
  const everywhere = [...dbLocations, ...locations];
  const region = dbLocations.find((l) => l.is_default);

  const idOf = (r) => String(r.entity_id ?? '').trim().toUpperCase();
  const group = (rows) => {
    const m = new Map();
    for (const r of rows) m.set(idOf(r), [...(m.get(idOf(r)) || []), r]);
    return m;
  };
  const consentsById = group(toRecords(sheets._consents));
  const manualById = group(toRecords(sheets._manual));
  const answersById = group(toRecords(sheets.form_responses));
  const erasures = new Set(toRecords(sheets._gdpr)
    .filter((r) => /eras|delet|supres|borra|olvido/.test(key(r.request_type)) && !/reject|rechaz|deneg/.test(key(r.status)))
    .map(idOf));

  const notes = new Map(), skip = new Map(), general = [], items = [], seen = new Set();

  for (const r of records) {
    const id = idOf(r);
    if (!id || !text(r.name)) {
      general.push(`Una fila de «data» no tiene ${id ? 'nombre (' + id + ')' : 'ID (' + (text(r.name) || 'sin nombre') + ')'}: no se trae.`);
      continue;
    }
    if (seen.has(id)) { general.push(`El ID ${id} está repetido en «data»: solo se trae la primera fila.`); continue; }
    seen.add(id);
    const n = [];
    notes.set(id, n);

    // En la hoja, las personas llevan «Persona» como formato o ninguno.
    const isPerson = !text(r.format) || key(r.format) === 'persona';
    const type = isPerson ? 'persona' : 'entidad';
    const fields = types.find((t) => t.slug === type)?.fields || [];
    if (!text(r.format)) n.push('Sin formato en la hoja: entra como persona.');

    const data = {};
    for (const f of FIELDS) {
      let v = text(r[f]);
      if (!v || (f === 'format' && isPerson)) continue;
      const def = fields.find((x) => x.key === f);
      if (f === 'founded') {
        if (/^\d+(\.\d+)?$/.test(v) && Number(v) > 3000) { // la hoja lo guardó como fecha
          const [y, mo, d] = serialParts(Number(v));
          v = [String(d).padStart(2, '0'), String(mo).padStart(2, '0'), y].join('/');
        }
        if (!/^\d{4}$/.test(v)) n.push(`«Desde» no es un año: «${v}». Se deja como está.`);
      }
      const list = def?.type === 'multiselect';
      if (list || def?.type === 'select') {
        const found = (list ? v.split(',').map((x) => x.trim()).filter(Boolean) : [v]).map((x) => {
          const m = matchOption(x, def.options || []);
          if (m.fixed) n.push(`${def.label}: «${x}» se corrige a «${m.value}».`);
          if (m.unknown) n.push(`${def.label}: «${x}» no está entre nuestras opciones. Se deja como está.`);
          return m.value;
        });
        data[f] = list ? [...new Set(found)] : found[0];
      } else data[f] = v;
    }
    for (const p of linkProblems(fields, data)) n.push(`${p.label}: «${data[p.key]}». ${p.problem}`);

    const priv = [...FIELDS, 'img', 'location'].filter((f) => flagged(r[f + '_private']));
    let name = text(r.name), staffNote = null;
    if (flagged(r.name_private)) {
      staffNote = 'Nombre real, marcado como privado: ' + name;
      name = HIDDEN_NAME;
      n.push(`El nombre es privado: en el mapa sale «${HIDDEN_NAME}», como hasta ahora.`);
    }

    let loc = findLocation(r, everywhere);
    if (!loc) {
      loc = everywhere.find((l) => l.level === 'area' && key(l.label) === key(r.island)) || region;
      n.push(`No se reconoce la ubicación «${[text(r.municipality), text(r.island)].filter(Boolean).join(', ') || 'vacía'}»: queda en ${loc?.label}.`);
    }

    const created = sheetDate(r.date_created);
    const revised = sheetDate(r.date_revised);
    if (!created) n.push('No se entiende la fecha de alta: quedará la de hoy.');
    const verified = yes(r.verified);
    let verifiedAt = null;
    if (verified) {
      verifiedAt = (manualById.get(id) || []).filter((m) => yes(m.verified) && yes(m.processed))
        .map((m) => sheetDate(m.processed_at)).filter(Boolean).sort()[0] || null;
      if (!verifiedAt) n.push('No consta cuándo se verificó: se usa la fecha de la última revisión.');
    }

    const consents = mapConsents(r, consentsById.get(id) || [], n, created,
      text(answersById.get(id)?.at(-1)?.consent_youtube));
    const mayPublish = yes(r.consent_publication);
    const isPublic = mayPublish && key(r.status) === 'activo';
    if (!isPublic) {
      const why = [!mayPublish && 'sin permiso de publicación',
        key(r.status) !== 'activo' && `estado «${text(r.status) || 'vacío'}»`].filter(Boolean).join(', ');
      n.push(`Entra oculta (${why}).`);
      if (!mayPublish) skip.set(id, 'No dio permiso de publicación.');
    } else if (!verified) {
      n.push('Sin verificar: sale en el mapa con la marca de pendiente y queda en «Por verificar».');
    }
    if (erasures.has(id)) skip.set(id, 'Pidió que se borraran sus datos.');

    const img = text(r.img);
    if (img && !/^https:\/\//i.test(img)) n.push('La imagen no es un enlace https: no se trae.');

    items.push({
      id, type, name, location: loc?.label ?? null,
      img: img && /^https:\/\//i.test(img) ? img : null,
      data, private_fields: priv,
      status: isPublic ? 'active' : 'hidden',
      verification_status: verified ? 'verified' : 'pending',
      verified_at: verifiedAt, verification_notes: staffNote,
      source_reference: text(r.source_reference),
      contributor_name: text(r.contributor_creator), contributor_email: text(r.contributor_email),
      created_at: created, updated_at: revised || created,
      consents
    });
    if (!text(r.contributor_email)) n.push('Sin correo de contacto: no podrán entrar en «Mi ficha».');
  }

  const loose = toRecords(sheets.form_responses).filter((r) => !seen.has(idOf(r))).length;
  if (loose) general.push(`Hay ${loose} respuesta(s) del formulario que no llegaron a «data»: no se traen.`);
  if (!sheets._consents) general.push('El archivo no trae la hoja «_consents»: los permisos entran sin el texto aceptado.');
  if (!sheets._locations) general.push('El archivo no trae la hoja «_locations»: los municipios que falten quedarán en su isla.');
  return { items, locations, notes, skip, general };
}

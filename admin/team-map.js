/*
 * ARCHIPIÉLAGO VIVO · PANEL · DEL EXCEL DE ENTIDADES A LAS FICHAS
 * Convierte la hoja «Entidades» de admin/plantilla-entidades.xlsx en lo que
 * espera import_team_items. No escribe nada.
 *
 * Son entidades que no se han inscrito: aquí no se lee ningún permiso, ni lo
 * que necesitan u ofrecen. La plantilla la genera scripts/plantilla-entidades.py.
 */
import { key, matchOption, toRecords } from './import-map.js';
import { linkProblems } from './links.js';

export const SHEET = 'Entidades';
const MAX_ROWS = 500;

// Título de la columna (sin asterisco ni número final) → campo de la ficha.
const COLUMNS = {
  'tipo de entidad': 'format', descripcion: 'description', proposito: 'mission', categoria: 'category',
  actividad: 'activity', publico: 'audience', ambito: 'territory', etiquetas: 'tags', desde: 'founded',
  web: 'url', instagram: 'instagram', facebook: 'facebook', youtube: 'youtube', tiktok: 'tiktok',
  linkedin: 'linkedin', x: 'x', telegram: 'telegram', mastodon: 'mastodon', bluesky: 'bsky'
};
const REQUIRED = ['nombre', 'isla', 'descripcion', 'fuente'];

const clean = (v) => String(v ?? '').trim();
const column = (h) => key(h).replace(/\*/g, '').replace(/\(.*\)/, '').replace(/\s+\d$/, '').trim();
const link = (v) => (/^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(v) ? 'https://' + v : v);
const noNumber = (v) => v.replace(/^\d+ - /, '');

// El mismo alfabeto que generate_item_id.
function newId() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => letters[n % letters.length]).join('');
}

function findLocation(island, town, locations) {
  const area = locations.find((l) => l.level !== 'locality' && key(l.label) === key(island));
  if (!town || !area) return { loc: area };
  const loc = locations.find((l) => l.level === 'locality' && key(l.area) === key(island) && key(l.locality) === key(town));
  return { loc: loc || area, lost: !loc };
}

/*
 * → { items, locations: [], notes: Map(id → [texto]), skip: Map(id → motivo), general: [texto] }
 */
export function mapTeamWorkbook(sheets, types, dbLocations) {
  const rows = sheets[SHEET];
  if (!rows) throw new Error(`El archivo no tiene la hoja «${SHEET}». Usen el Excel de ejemplo que se descarga aquí.`);
  const heads = (rows[0] || []).map(column);
  const missing = REQUIRED.filter((h) => !heads.includes(h));
  if (missing.length) throw new Error(`Faltan columnas en la hoja «${SHEET}»: ${missing.join(', ')}.`);

  const fields = types.find((t) => t.slug === 'entidad')?.fields || [];
  const notes = new Map(), skip = new Map(), general = [], items = [];
  let left = 0;
  // Fila de Excel de cada registro: toRecords quita las vacías.
  const filled = rows.slice(1).map((r, i) => ({ r, line: i + 2 })).filter(({ r }) => r.some((v) => clean(v)));
  const names = rows[0].map((h, i) => `${i}|${h}`);
  const records = toRecords([names, ...filled.map(({ r }) => r)]);

  records.forEach((record, i) => {
    const line = filled[i].line;
    const values = {};
    for (const [h, v] of Object.entries(record)) {
      const c = column(h.slice(h.indexOf('|') + 1));
      if (clean(v)) (values[c] ||= []).push(clean(v));
    }
    const one = (c) => values[c]?.[0] || '';
    const name = one('nombre');
    if (/^ejemplo\b/.test(key(name))) return;
    if (!name) { general.push(`La fila ${line} no tiene nombre: no entra.`); return; }
    if (items.length >= MAX_ROWS) { left++; return; }

    const id = newId();
    const n = [];
    notes.set(id, n);

    const data = {};
    for (const [c, f] of Object.entries(COLUMNS)) {
      const def = fields.find((x) => x.key === f);
      if (!values[c] || !def) continue;
      if (def.type === 'multiselect' || def.type === 'select') {
        const all = def.type === 'select' ? [one(c)] : values[c].flatMap((v) => v.split(/[,;]/)).map((v) => v.trim()).filter(Boolean);
        const found = [];
        for (const v of all) {
          const m = matchOption(noNumber(v), (def.options || []).map(noNumber));
          if (m.unknown) { n.push(`${def.label}: «${v}» no está entre nuestras opciones y no se guarda.`); continue; }
          if (m.fixed) n.push(`${def.label}: «${v}» se corrige a «${m.value}».`);
          found.push(def.options.find((o) => noNumber(o) === m.value));
        }
        if (found.length) data[f] = def.type === 'select' ? found[0] : [...new Set(found)];
      } else if (f === 'tags') data[f] = values[c].join(', ');
      else if (def.type === 'url') data[f] = link(one(c));
      else data[f] = one(c);
    }
    for (const p of linkProblems(fields, data)) n.push(`${p.label}: «${data[p.key]}». ${p.problem}`);
    if (!data.description) n.push('Sin descripción.');
    if (data.founded && !/^\d{4}$/.test(data.founded)) n.push(`«Desde» no es un año: «${data.founded}». Se deja como está.`);

    const { loc, lost } = findLocation(one('isla'), one('municipio'), dbLocations);
    if (lost) n.push(`No hay un municipio «${one('municipio')}» en ${loc.label}: queda en toda la isla.`);

    let email = one('correo de contacto').toLowerCase();
    if (email && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) {
      n.push(`El correo «${email}» no es válido: no se guarda.`);
      email = '';
    }
    if (!email) n.push('Sin correo de contacto: no se le podrá escribir desde aquí.');

    let logo = link(one('logo'));
    if (logo && !/^https:\/\//i.test(logo)) {
      n.push('El logo no es un enlace https: habrá que subirlo a mano.');
      logo = '';
    }

    items.push({
      id, type: 'entidad', name, team: true, status: 'active', verification_status: 'pending',
      location: loc?.label ?? (one('isla') || '(sin isla)'), data, logo,
      contributor_email: email || null,
      source_reference: link(one('fuente')),
      verification_notes: one('notas internas') || null
    });
  });

  if (left) general.push(`Solo entran las primeras ${MAX_ROWS} entidades. Suban las otras ${left} en otro archivo.`);
  if (!items.length) throw new Error('No hay ninguna entidad que añadir. La fila de ejemplo no cuenta.');
  return { items, locations: [], notes, skip, general };
}

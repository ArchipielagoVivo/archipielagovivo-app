// Leer una página ajena: qué direcciones se admiten y qué evento cuenta su HTML.
// Todo lo que sale de aquí es una propuesta: la persona la revisa antes de publicar.

export type Draft = {
  title?: string; description?: string; organizer?: string;
  starts_on?: string; starts_at?: string; ends_on?: string; ends_at?: string;
  mode?: string; place?: string; address?: string; cost?: string; price?: string; kind?: string; topic?: string;
  other_dates?: string[]; contacts?: string[];
};

/* ---------- Direcciones ---------- */

/** ¿Es una dirección de la red pública? Lo que no se reconoce, no. */
export function publicIp(ip: string): boolean {
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number);
  if (v4) {
    const [a, b, c] = v4;
    return v4.every((n) => n <= 255) && !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
  }
  // En IPv6 solo se usa 2000::/3; fuera, los que esconden una IPv4 (6to4, Teredo) y los de ejemplo.
  const s = ip.toLowerCase();
  return /^[23][0-9a-f]{3}:/.test(s) && !/^(2002:|2001:0{0,3}:|2001:0?db8:|2001::)/.test(s);
}

/** La dirección limpia, o null si no es una página pública normal. */
export function pageUrl(raw: string, base?: string): URL | null {
  let u: URL;
  try { u = new URL(raw, base); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!['http:', 'https:'].includes(u.protocol) || u.port || u.username || u.password) return null;
  if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host) || /\.(local|internal|localhost|home|lan|arpa|test|onion)$/.test(host)) return null;
  u.hash = '';
  return u;
}

/* ---------- Texto ---------- */

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', iexcl: '¡', iquest: '¿',
  laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', middot: '·', euro: '€', ordm: 'º', ordf: 'ª'
};
export const decode = (s: string) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (all, e: string) => {
  if (e[0] !== '#') return NAMED[e] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});

/** Texto llano: sin etiquetas ni espacios de más; conserva los saltos de línea. */
export function plain(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined;
  const t = decode(String(v).slice(0, 20000).replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]*>/g, ' '))
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return undefined;
  return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

// Correos y teléfonos pueden ser de una persona particular: se apartan del
// texto y quien revisa decide si pone alguno.
const PERSONAL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w/.-])(?:\+34[ .-]?)?[6-9]\d{2}[ .-]?(?:\d{3}[ .-]?\d{3}|\d{2}[ .-]?\d{2}[ .-]?\d{2})(?![\w/-])/g;
export function withoutContacts(d: Draft): Draft {
  const found = new Set<string>(d.contacts ?? []);
  const out = { ...d };
  for (const k of ['title', 'description', 'organizer', 'address', 'place', 'price'] as const) {
    if (!out[k]) continue;
    for (const m of out[k]!.match(PERSONAL) ?? []) found.add(m.trim());
    out[k] = out[k]!.replace(PERSONAL, '').replace(/[^\S\n]{2,}/g, ' ').trim() || undefined;
  }
  out.contacts = [...found].slice(0, 4);
  return out;
}

/* ---------- Fechas ---------- */

const ZONE = 'Atlantic/Canary';
export const canaryToday = (now = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, dateStyle: 'short' }).format(now);
export const validDate = (s: unknown): s is string => typeof s === 'string' && /^20\d\d-\d\d-\d\d$/.test(s) &&
  !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
export const validTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Fecha ISO → día y hora de Canarias. Sin zona, se entiende que ya lo es. */
export function localDate(v: unknown): { day?: string; time?: string } {
  const m = typeof v === 'string' && v.trim().match(/^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::\d\d(?:\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)?)?$/);
  if (!m || !validDate(m[1])) return {};
  if (!m[2]) return { day: m[1] };
  if (!m[3]) return { day: m[1], time: validTime(m[2]) ? m[2] : undefined };
  const at = new Date(`${m[1]}T${m[2]}:00${m[3].replace(/^([+-]\d\d)(\d\d)$/, '$1:$2')}`);
  if (Number.isNaN(at.getTime())) return { day: m[1] };
  const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, dateStyle: 'short', timeStyle: 'short' }).format(at).split(' ');
  return { day, time };
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** «5 de diciembre, de 9:00 a 13:30». Sin año, la próxima vez que llega. */
export function datesInText(text: string, today: string): { days: string[]; starts_at?: string; ends_at?: string } {
  const days = new Set<string>();
  const re = new RegExp(`\\b(\\d{1,2})(?:\\s+de)?\\s+(${MONTHS.join('|')}|setiembre)\\b(?:\\s+(?:de|del)?\\s*(20\\d\\d))?`, 'gi');
  for (const m of text.matchAll(re)) {
    const month = m[2].toLowerCase() === 'setiembre' ? 9 : MONTHS.indexOf(m[2].toLowerCase()) + 1;
    const md = `${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    let day = `${m[3] ?? today.slice(0, 4)}-${md}`;
    if (!m[3] && day < today) day = `${Number(today.slice(0, 4)) + 1}-${md}`;
    if (validDate(day)) days.add(day);
  }
  const hhmm = (h: string, min = '00') => { const t = `${h.padStart(2, '0')}:${min}`; return validTime(t) ? t : undefined; };
  const span = text.match(/\b(\d{1,2})[:.](\d\d)\s*(?:h\w*\.?)?\s*(?:a|-|–|hasta las)\s*(\d{1,2})[:.](\d\d)\b/i);
  const one = text.match(/\ba las? (\d{1,2})(?:[:.](\d\d))?\b/i);
  return { days: [...days], ...(span ? { starts_at: hhmm(span[1], span[2]), ends_at: hhmm(span[3], span[4]) } : one ? { starts_at: hhmm(one[1], one[2]) } : {}) };
}

/* ---------- La página ---------- */

// deno-lint-ignore no-explicit-any
type Json = any;
const list = (v: Json): Json[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

function findEvent(node: Json, depth = 0): Json {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (list(node['@type']).some((t) => typeof t === 'string' && /(^|\/)\w*Event$/.test(t)) && node.startDate) return node;
  for (const v of Object.values(node)) {
    const got = findEvent(v, depth + 1);
    if (got) return got;
  }
  return null;
}

function fromEvent(e: Json): Draft & { image?: string } {
  const start = localDate(e.startDate), end = localDate(e.endDate);
  const places = list(e.location);
  const spot = places.find((p) => p && p['@type'] !== 'VirtualLocation');
  const addr = spot?.address;
  const parts = (typeof addr === 'object' && addr ? [addr.streetAddress, addr.addressLocality, addr.addressRegion] : [addr]).filter((x) => typeof x === 'string');
  const mode = /Mixed/i.test(String(e.eventAttendanceMode)) ? 'hybrid'
    : /Online/i.test(String(e.eventAttendanceMode)) || (places.length && !spot) ? 'online' : spot ? 'in_person' : undefined;
  const offer = list(e.offers)[0];
  const price = offer?.price ?? offer?.lowPrice;
  const free = e.isAccessibleForFree === true || String(e.isAccessibleForFree).toLowerCase() === 'true' || (price != null && price !== '' && Number(price) === 0);
  const image = list(e.image)[0];
  return {
    title: plain(e.name, 120), description: plain(e.description, 2000),
    organizer: plain(list(e.organizer).map((o) => (typeof o === 'string' ? o : o?.name)).filter(Boolean).join(', '), 200),
    starts_on: start.day, starts_at: start.time, ends_on: end.day, ends_at: end.time, mode,
    address: plain([...new Set([typeof spot === 'string' ? spot : spot?.name, parts[0]].filter(Boolean))].join(', '), 200),
    place: plain([typeof spot === 'string' ? spot : spot?.name, ...parts].filter(Boolean).join(', '), 300),
    ...(free ? { cost: 'free' } : Number(price) > 0 ? { cost: 'paid', price: plain(`${String(price).replace('.', ',')} ${!offer.priceCurrency || offer.priceCurrency === 'EUR' ? '€' : offer.priceCurrency}`, 80) } : {}),
    image: typeof image === 'string' ? image : image?.url ?? image?.contentUrl
  };
}

/** El HTML → { draft, image, text }. `text` es lo que se da al modelo junto al cartel. */
export function readPage(html: string, url: string, today: string): { draft: Draft; image: string | null; text: string; login: boolean } {
  const meta: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<meta\s[^>]{0,6000}>/gi)) {
    const attr = (n: string) => { const m = tag.match(new RegExp(`\\s${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m && (m[1] ?? m[2] ?? m[3]); };
    const key = (attr('property') ?? attr('name') ?? '').toLowerCase();
    const value = attr('content');
    if (key && value && !(key in meta)) meta[key] = decode(value);
  }
  let event: Json = null;
  for (const m of html.matchAll(/<script[^>]{0,300}type\s*=\s*["']?application\/ld\+json["']?[^>]{0,300}>([\s\S]*?)<\/script>/gi)) {
    try { event = findEvent(JSON.parse(m[1].trim())); } catch { /* mal escrito: como si no estuviera */ }
    if (event) break;
  }
  const { image: eventImage, ...rich } = event ? fromEvent(event) : {} as Draft & { image?: string };
  const title = plain(meta['og:title'] ?? meta['twitter:title'] ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1], 120);
  const description = plain(meta['og:description'] ?? meta['twitter:description'] ?? meta.description, 2000);
  const draft: Draft = { ...rich, title: rich.title ?? title, description: rich.description ?? description };
  if (!draft.starts_on) {
    const seen = datesInText(`${title ?? ''}\n${description ?? ''}`, today);
    if (seen.days.length) Object.assign(draft, { starts_on: seen.days[0], starts_at: seen.starts_at, ends_at: seen.ends_at, other_dates: seen.days.slice(1, 9) });
  }
  const image = pageUrl(eventImage ?? meta['og:image:secure_url'] ?? meta['og:image'] ?? meta['twitter:image'] ?? '', url);
  const login = !event && /facebook\.com|instagram\.com/.test(new URL(url).hostname) &&
    (!description || /^(iniciar sesi[oó]n|log ?in|entrar|facebook|instagram)\b/i.test(title ?? 'login'));
  return { draft, image: image && (eventImage || meta['og:image:secure_url'] || meta['og:image'] || meta['twitter:image']) ? image.href : null,
    text: [title, description].filter(Boolean).join('\n'), login };
}

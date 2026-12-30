/**
 * event-draft · Edge Function
 *
 * Propone los datos de un evento a partir de un enlace o de un cartel, para el
 * formulario de la agenda, en el panel y en «Mi ficha». No guarda ni publica nada.
 *
 *  Quien lleva la agenda o una ficha que puede anunciar (event_draft_role), con su sesión:
 *   POST {action:"state"}               → { poster }  ¿se pueden leer carteles?
 *   POST {action:"link", url}           → { url, draft, text, image }
 *        image, el cartel de la página en data:
 *   POST {action:"poster", image, text?, kinds, topics} → { draft }
 *        image, data:image/jpeg;base64,… (como mucho, 3 MB)
 *  Solo quien lleva la agenda:
 *   POST {action:"tip", id}             → { image }  cartel que llegó al grupo de Telegram
 *
 * Secretos opcionales: CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_AI_TOKEN. Sin ellos,
 * los enlaces se leen igual y los carteles se rellenan a mano.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';
import { canaryToday, pageUrl, publicIp, readPage, withoutContacts } from './page.ts';
import { askReader, dataUrl, readAnswer, readerKeys, request } from './poster.ts';
import { telegramPhoto } from '../_shared/telegram.ts';

const env = (k: string, d = '') => Deno.env.get(k) ?? d;
const MAX_HTML = 2_000_000;
const MAX_IMAGE = 6_000_000;

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    return keys.default ?? Object.values(keys)[0] ?? '';
  } catch { return ''; }
}
const db = createClient(env('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false } });

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, apikey, authorization, x-client-info'
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });
// Su texto se enseña en el formulario. `keep`: el enlace vale, aunque no se pueda leer.
class Problem extends Error { constructor(text: string, public keep = false) { super(text); } }

const DENIED: Record<string, string> = {
  none: 'Esto es para el equipo y para las entidades verificadas del mapa.',
  limit: 'Has hecho muchas lecturas seguidas. Prueba más tarde o rellénalo a mano.',
  full: 'Hoy ya se han hecho todas las lecturas del día. Rellénalo a mano.'
};

async function member(req: Request): Promise<string | null> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token.startsWith('eyJ')) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user.id;
}

/* ---------- Páginas ajenas ---------- */

// El nombre tiene que llevar solo a direcciones públicas. Se pregunta por
// HTTPS porque aquí no hay otra forma segura de resolverlo.
async function checkHost(host: string) {
  const ask = async (type: string) => {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,
      { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Problem('No se ha podido comprobar la dirección. Prueba otra vez.');
    const { Answer = [] } = await res.json() as { Answer?: { type: number; data: string }[] };
    return Answer.filter((a) => a.type === (type === 'A' ? 1 : 28)).map((a) => a.data);
  };
  const ips = (await Promise.all([ask('A'), ask('AAAA')])).flat();
  if (!ips.length || !ips.every(publicIp)) throw new Problem('Ese enlace no se puede abrir.');
}

async function get(raw: string, accept: string, max: number): Promise<{ url: string; type: string; bytes: Uint8Array }> {
  let url = pageUrl(raw);
  const signal = AbortSignal.timeout(12000);
  for (let hop = 0; url && hop < 6; hop++) {
    await checkHost(url.hostname);
    const res = await fetch(url, { redirect: 'manual', signal,
      headers: { accept, 'accept-language': 'es', 'user-agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)' } });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      url = pageUrl(res.headers.get('location') ?? '', url.href);   // cada salto se vuelve a comprobar
      continue;
    }
    if (!res.ok || !res.body) { await res.body?.cancel(); throw new Problem('Esa página no se deja leer.', true); }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of res.body) {
      size += c.byteLength;
      if (size > max) {
        if (accept.startsWith('image')) throw new Problem('La imagen pesa demasiado.');
        chunks.push(c.subarray(0, c.byteLength - (size - max)));   // las etiquetas van al principio
        break;
      }
      chunks.push(c);
    }
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let at = 0;
    for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
    return { url: url.href, type: (res.headers.get('content-type') ?? '').toLowerCase(), bytes };
  }
  throw new Problem('Ese enlace no se puede abrir.');
}

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

async function link(raw: string) {
  const page = await get(raw, 'text/html,application/xhtml+xml', MAX_HTML);
  const direct = TYPES.find((t) => page.type.startsWith(t));   // el enlace es el propio cartel
  if (direct) return { url: page.url, draft: {}, text: '', image: dataUrl(direct, page.bytes) };
  if (!/html/.test(page.type)) throw new Problem('Ese enlace no es una página web.');
  const charset = page.type.match(/charset=["']?([\w-]+)/)?.[1] ?? 'utf-8';
  let html: string;
  try { html = new TextDecoder(charset).decode(page.bytes); } catch { html = new TextDecoder().decode(page.bytes); }
  const { draft, image, text, login } = readPage(html, page.url, canaryToday());
  if (login) throw new Problem('Facebook e Instagram no dejan leer ese enlace. Sube el cartel o rellénalo a mano.', true);
  let found: string | null = null;
  if (image) {
    try {
      const got = await get(image, 'image/webp,image/jpeg,image/png', MAX_IMAGE);
      const type = TYPES.find((t) => got.type.startsWith(t));
      if (type) found = dataUrl(type, got.bytes);
    } catch (e) { console.warn('imagen del enlace', (e as Error).message); }
  }
  return { url: page.url, draft: withoutContacts(draft), text, image: found };
}

/* ---------- Carteles ---------- */

const keys = readerKeys(env);

async function poster(body: Record<string, unknown>) {
  if (!keys) throw new Problem('La lectura de carteles no está activada. Rellénalo a mano.');
  const image = String(body.image ?? '');
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(image) || image.length > 4_000_000) throw new Problem('Esa imagen no se puede leer.');
  const names = (v: unknown) => (Array.isArray(v) ? v : []).filter((k): k is string => typeof k === 'string' && k.length <= 60).slice(0, 30);
  const kinds = names(body.kinds), topics = names(body.topics);
  const today = canaryToday();
  const res = await askReader(keys, request(image, String(body.text ?? ''), kinds, topics, today));
  if (!res.ok) {
    console.error('Workers AI', res.status, (await res.text()).slice(0, 500));
    throw new Problem(res.status === 429 ? 'Hoy ya se han leído todos los carteles que permite el plan gratuito. Rellénalo a mano.'
      : res.status === 401 || res.status === 403 ? 'La clave para leer carteles no vale. Avisa a administración y rellénalo a mano.'
      : 'No se ha podido leer el cartel. Rellénalo a mano.');
  }
  const draft = readAnswer(await res.json(), kinds, topics, today);
  if (!draft) throw new Problem('No se ha entendido el cartel. Rellénalo a mano.');
  return { draft };
}

// El cartel que alguien mandó al grupo de Telegram, para revisarlo en el panel.
async function tipImage(user: string, id: number) {
  const { data: role } = await db.rpc('event_draft_role', { p_user: user });
  if (role !== 'team' || !Number.isSafeInteger(id)) throw new Problem(DENIED.none);
  const { data: tip, error } = await db.from('agenda_tips').select('file_id').eq('id', id).eq('status', 'pending').maybeSingle();
  if (error) throw error;
  if (!tip) throw new Problem('Ese cartel ya lo ha revisado otra persona.');
  return { image: dataUrl('image/jpeg', await telegramPhoto(env('TELEGRAM_BOT_TOKEN'), tip.file_id)) };
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    try {
      const user = await member(req);
      if (!user) return json({ error: 'Vuelve a entrar para leerlo, o rellénalo a mano.' }, 401);
      const body = await req.json().catch(() => ({})) as Record<string, unknown>;
      if (body.action === 'state') {
        const { data: role, error } = await db.rpc('event_draft_role', { p_user: user });
        if (error) throw error;
        return json({ poster: !!keys && !!role });
      }
      if (body.action === 'tip') return json(await tipImage(user, Number(body.id)));
      if (body.action !== 'link' && body.action !== 'poster') return json({ error: 'Acción desconocida' }, 400);
      const { data: got, error } = await db.rpc('claim_event_draft', { p_user: user });
      if (error) throw error;
      if (got !== 'ok') return json({ error: DENIED[got] ?? DENIED.none }, got === 'none' ? 403 : 429);
      return json(body.action === 'link' ? await link(String(body.url ?? '')) : await poster(body));
    } catch (e) {
      if (e instanceof Problem) return json({ error: e.message, keep: e.keep }, 422);
      console.error('event-draft', e);
      return json({ error: 'No se ha podido leer. Rellénalo a mano.' }, 502);
    }
  });
}

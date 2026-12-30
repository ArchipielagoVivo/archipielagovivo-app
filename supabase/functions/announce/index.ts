/**
 * announce · Edge Function
 *
 * Difusión de las fichas verificadas. La llama cada 15 minutos la
 * GitHub Action .github/workflows/announce.yml (o cualquier cron) con
 * la cabecera x-notify-secret.
 *
 *  1. Redes: publica las bienvenidas con status = 'approved' cuya hora
 *     (scheduled_for) ha llegado, en Bluesky y/o Mastodon si están
 *     configurados, y en el canal o grupo de Telegram. La publicación menciona a la propia entidad y, en
 *     respuestas encadenadas ("comentarios"), al resto de entidades
 *     verificadas con perfil en esa red.
 *  2. Correo periódico: cada newsletter_interval_days (14 por defecto)
 *     crea en Brevo un BORRADOR de campaña con las fichas verificadas desde
 *     el último envío, las próximas actividades de la agenda y, si hay una
 *     nueva, la carta de Ajustes. No lo envía:
 *     alguien lo revisa y lo envía desde Brevo. Desde el panel se puede ver y
 *     rehacer ese borrador mientras no se haya enviado.
 *  3. Agenda (?only=agenda): publica cada actividad en su grupo de Telegram y
 *     corrige o retira el mensaje cuando cambia. La llama la base de datos
 *     cada 5 minutos (migración 20261229030000_agenda_telegram.sql).
 *
 * Instagram, X y WhatsApp no permiten publicar así de forma gratuita y
 * sencilla: el panel ofrece el texto y las menciones para copiar.
 *
 * Secretos:
 *   NOTIFY_SECRET                       mismo que notify-verifiers
 *   BSKY_HANDLE, BSKY_APP_PASSWORD      opcional · cuenta de Bluesky (contraseña de aplicación)
 *   MASTODON_URL, MASTODON_TOKEN        opcional · p. ej. https://<servidor> + token con write:statuses
 *   PIXELFED_URL, PIXELFED_TOKEN        opcional · p. ej. https://<servidor> + token personal con permiso write
 *                                       (solo fichas con imagen: Pixelfed exige foto)
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID opcional · bot (de @BotFather) administrador del canal o
 *                                       grupo; CHAT_ID como @nombrecanal o id numérico
 *   TELEGRAM_WELCOME_CHAT_ID            opcional · grupo «Bienvenida»: las bienvenidas salen también allí,
 *                                       con el mismo bot (@nombre, id o enlace de un mensaje del grupo).
 *                                       En SOCIAL_NO_MENTIONS se llama telegram_welcome.
 *   TELEGRAM_AGENDA_CHAT_ID             opcional · grupo de la agenda, con el mismo bot: @nombre, id o
 *                                       enlace de uno de sus mensajes (https://t.me/c/…)
 *   PUBLISH_TOKEN, PUBLISH_REPO         opcional · clave de GitHub que solo puede lanzar workflows, para
 *                                       publicar la web en cuanto cambia la agenda
 *   BREVO_API_KEY, MAIL_FROM            para el borrador del correo
 *   SITE_NAME, SITE_URL                 nombre y web que aparecen en el correo
 *   SIGNUP_URL, FORM_URL                páginas boletin/ e inscripcion/
 *   SHARE_URL                           páginas para compartir cada ficha (…/ficha/), con su imagen
 *   SOCIAL_NO_MENTIONS                  redes sin comentarios de menciones, p. ej. "pixelfed,mastodon"
 *                                       (la propia ficha se sigue mencionando si tiene cuenta)
 *   SOCIAL_MIN_GAP_MINUTES              minutos mínimos entre bienvenidas (por defecto 15)
 *   DRY_RUN                             "true" para no publicar nada (solo devuelve lo que haría)
 */

import { createClient } from 'npm:@supabase/supabase-js@2';
import { brevo, removeWithdrawn, syncItemContacts, syncSignups } from '../_shared/brevo.ts';
import { chatId, telegram } from '../_shared/telegram.ts';
import { type Activity, canaryNow, outdated, type Post, syncAgenda } from './agenda.ts';
import { altText, imageUrl, newsletterHtml } from './newsletter.ts';
import { fit, LIMITS, ownLine } from './welcome.ts';

const env = (k: string, d = '') => Deno.env.get(k) ?? d;

// Clave de servicio: la antigua (SUPABASE_SERVICE_ROLE_KEY) o la nueva
// (SUPABASE_SECRET_KEYS, un JSON {nombre: clave}).
function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    return keys.default ?? Object.values(keys)[0] ?? '';
  } catch { return ''; }
}
const DRY = env('DRY_RUN') === 'true';

const db = createClient(env('SUPABASE_URL'), serviceKey(), {
  auth: { persistSession: false }
});

type Mention = { item_id: string; name: string; handle: string };

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

export function chunkMentions(handles: string[], prefix: string, perChunk: number, maxChars: number): string[] {
  const chunks: string[] = [];
  let cur: string[] = [];
  const text = (list: string[]) => list.map((h) => prefix + h).join(' ');
  for (const h of handles) {
    const next = [...cur, h];
    if (cur.length && (next.length > perChunk || text(next).length > maxChars)) {
      chunks.push(text(cur));
      cur = [h];
    } else {
      cur = next;
    }
  }
  if (cur.length) chunks.push(text(cur));
  return chunks;
}

async function mentionsFor(network: string, excludeItem: string): Promise<Mention[]> {
  const { data, error } = await db.rpc('social_mentions', { network, exclude_item: excludeItem });
  if (error) throw error;
  return (data ?? []) as Mention[];
}

/* ------------------------------------------------------------------ */
/* Página para compartir la ficha                                      */
/* ------------------------------------------------------------------ */

export type Share = { url: string; image: string; title: string; description: string };

const unescapeHtml = (v: string) =>
  v.replace(/&(lt|gt|quot|#39|amp);/g, (_, k) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' }[k as string]!));

// Lee la página que genera scripts/fichas. Solo vale si es de la última
// versión de la ficha: si alguien acaba de retirar su imagen o su ubicación,
// la anterior puede tardar unos minutos en rehacerse y no se debe publicar.
export function parseShare(html: string, url: string, version: string): Share | null {
  const meta = (name: string) => {
    const m = html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`));
    return m ? unescapeHtml(m[1]) : '';
  };
  const image = meta('og:image');
  if (!image || meta('ficha-version') !== version) return null;
  return { url, image, title: meta('og:title'), description: meta('og:description') };
}

async function sharePage(e: Record<string, any>): Promise<Share | null> {
  const base = env('SHARE_URL');
  if (!base || e.verification_status !== 'verified') return null;
  const url = `${base.replace(/\/*$/, '/')}${encodeURIComponent(e.id)}/`;
  try {
    // Sin caché: la web va detrás de una CDN que guarda las páginas unos minutos.
    const res = await fetch(`${url}?v=${Date.now()}`, { signal: AbortSignal.timeout(10000), headers: { 'cache-control': 'no-cache' } });
    return res.ok ? parseShare(await res.text(), url, e.content_updated_at ?? '') : null;
  } catch {
    return null;
  }
}

// Cambia el enlace al mapa (…?item=ID) por el de la página de la ficha.
export const withShareLink = (text: string, id: string, share: Share | null) =>
  share ? text.replace(new RegExp(`https?://\\S+[?&](?:item|id)=${id}(?![\\w-])`, 'g'), share.url) : text;

/* ------------------------------------------------------------------ */
/* Bluesky                                                             */
/* ------------------------------------------------------------------ */

const BSKY = 'https://bsky.social/xrpc';
const enc = new TextEncoder();

async function bskySession() {
  const res = await fetch(`${BSKY}/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: env('BSKY_HANDLE'), password: env('BSKY_APP_PASSWORD') })
  });
  if (!res.ok) throw new Error(`Bluesky login ${res.status}`);
  return (await res.json()) as { accessJwt: string; did: string };
}

async function resolveDid(handle: string): Promise<string | null> {
  const res = await fetch(`${BSKY}/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`);
  if (!res.ok) return null;
  return ((await res.json()) as { did?: string }).did ?? null;
}

// Facetas (menciones y enlaces) con posiciones en bytes UTF-8.
export async function bskyFacets(text: string, resolve = resolveDid) {
  const facets: unknown[] = [];
  const byteIndex = (i: number) => enc.encode(text.slice(0, i)).length;

  for (const m of text.matchAll(/(^|\s)@([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/gi)) {
    const start = m.index! + m[1].length;
    const did = await resolve(m[2].toLowerCase());
    if (!did) continue;
    facets.push({
      index: { byteStart: byteIndex(start), byteEnd: byteIndex(start + 1 + m[2].length) },
      features: [{ $type: 'app.bsky.richtext.facet#mention', did }]
    });
  }
  for (const m of text.matchAll(/https?:\/\/[^\s)]+/g)) {
    facets.push({
      index: { byteStart: byteIndex(m.index!), byteEnd: byteIndex(m.index! + m[0].length) },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }]
    });
  }
  return facets;
}

// Bluesky no lee la vista previa por su cuenta: hay que mandarle la imagen.
async function bskyCard(accessJwt: string, share: Share) {
  const pic = await fetch(share.image);
  if (!pic.ok) throw new Error(`imagen ${pic.status}`);
  const up = await fetch(`${BSKY}/com.atproto.repo.uploadBlob`, {
    method: 'POST',
    headers: { 'content-type': 'image/jpeg', authorization: `Bearer ${accessJwt}` },
    body: await pic.arrayBuffer()
  });
  if (!up.ok) throw new Error(`Bluesky blob ${up.status}`);
  const { blob } = (await up.json()) as { blob: unknown };
  return {
    $type: 'app.bsky.embed.external',
    external: { uri: share.url, title: share.title, description: share.description, thumb: blob }
  };
}

// Sin página de la ficha: la imagen va suelta, con su texto alternativo.
async function bskyImage(accessJwt: string, img: string, alt: string) {
  const pic = await fetch(img);
  if (!pic.ok) throw new Error(`imagen ${pic.status}`);
  const type = pic.headers.get('content-type') || 'image/jpeg';
  const data = await pic.arrayBuffer();
  if (data.byteLength > 1_000_000) throw new Error('imagen de más de 1 MB');
  const up = await fetch(`${BSKY}/com.atproto.repo.uploadBlob`, {
    method: 'POST',
    headers: { 'content-type': type, authorization: `Bearer ${accessJwt}` },
    body: data
  });
  if (!up.ok) throw new Error(`Bluesky blob ${up.status}`);
  const { blob } = (await up.json()) as { blob: unknown };
  return { $type: 'app.bsky.embed.images', images: [{ image: blob, alt }] };
}

async function postBluesky(body: string, _own: null, others: string[], share: Share | null,
  img?: string | null, alt = '') {
  const s = await bskySession();
  const create = async (text: string, reply?: unknown, embed?: unknown) => {
    const record: Record<string, unknown> = {
      $type: 'app.bsky.feed.post',
      text,
      facets: await bskyFacets(text),
      createdAt: new Date().toISOString(),
      langs: ['es']
    };
    if (reply) record.reply = reply;
    if (embed) record.embed = embed;
    const res = await fetch(`${BSKY}/com.atproto.repo.createRecord`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${s.accessJwt}` },
      body: JSON.stringify({ repo: s.did, collection: 'app.bsky.feed.post', record })
    });
    if (!res.ok) throw new Error(`Bluesky post ${res.status}: ${await res.text()}`);
    return (await res.json()) as { uri: string; cid: string };
  };

  const main = body; // ya lleva la cuenta de la entidad y cabe (ver welcome.ts)

  // Si la imagen falla, la bienvenida sale igual, solo con texto.
  const embed = share
    ? await bskyCard(s.accessJwt, share).catch((err) => { console.error('bsky card', err); })
    : img && /^https?:/.test(img)
      ? await bskyImage(s.accessJwt, img, alt).catch((err) => { console.error('bsky imagen', err); })
      : undefined;
  const root = await create(main, undefined, embed);
  let parent = root;
  for (const chunk of chunkMentions(others, '@', 10, 280)) {
    parent = await create(`Con ${chunk}`, { root, parent });
  }
  const rkey = root.uri.split('/').pop();
  return { uri: root.uri, url: `https://bsky.app/profile/${s.did}/post/${rkey}` };
}

/* ------------------------------------------------------------------ */
/* Mastodon                                                            */
/* ------------------------------------------------------------------ */

// Sube la imagen a Mastodon o Pixelfed (misma API) y devuelve su id.
async function uploadMedia(base: string, token: string, img: string, alt?: string, path = '/api/v2/media') {
  const pic = await fetch(img);
  if (!pic.ok) throw new Error(`no se pudo descargar la imagen (${pic.status})`);
  const blob = await pic.blob();
  const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const form = new FormData();
  form.append('file', blob, `ficha.${ext}`);
  if (alt) form.append('description', alt);
  const up = await fetch(`${base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  if (!up.ok) throw new Error(`media ${up.status}: ${await up.text()}`);
  return ((await up.json()) as { id: string }).id;
}

async function postMastodon(body: string, _own: null, others: string[], img?: string | null, alt?: string) {
  const base = env('MASTODON_URL').replace(/\/+$/, '');
  // Si la imagen falla, la bienvenida sale igual, solo con texto.
  const media = img && /^https?:/.test(img)
    ? await uploadMedia(base, env('MASTODON_TOKEN'), img, alt).catch((err) => { console.error('mastodon imagen', err); return null; })
    : null;
  const create = async (status: string, inReplyTo?: string) => {
    const res = await fetch(`${base}/api/v1/statuses`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env('MASTODON_TOKEN')}`,
        'content-type': 'application/json',
        'idempotency-key': crypto.randomUUID()
      },
      // La bienvenida es pública; los comentarios con menciones van «unlisted»
      // para no llenar la cronología pública (lo piden servidores como mastodon.art).
      body: JSON.stringify({
        status, in_reply_to_id: inReplyTo, visibility: inReplyTo ? 'unlisted' : 'public', language: 'es',
        ...(media && !inReplyTo ? { media_ids: [media] } : {})
      })
    });
    if (!res.ok) throw new Error(`Mastodon ${res.status}: ${await res.text()}`);
    return (await res.json()) as { id: string; url: string };
  };

  const root = await create(body.slice(0, 500));
  let parent = root.id;
  for (const chunk of chunkMentions(others, '@', 10, 450)) {
    parent = (await create(`Con ${chunk}`, parent)).id;
  }
  return { id: root.id, url: root.url };
}

/* ------------------------------------------------------------------ */
/* Pixelfed (API compatible con Mastodon; cada publicación lleva foto)  */
/* ------------------------------------------------------------------ */

async function postPixelfed(body: string, _own: null, others: string[], img?: string | null, alt?: string) {
  if (!img || !/^https?:/.test(img)) return { skipped: 'sin imagen' };
  const base = env('PIXELFED_URL').replace(/\/+$/, '');
  const auth = { authorization: `Bearer ${env('PIXELFED_TOKEN')}` };

  const media = { id: await uploadMedia(base, env('PIXELFED_TOKEN'), img, alt, '/api/v1/media')
    .catch((err) => { throw new Error(`Pixelfed: ${(err as Error).message}`); }) };

  const create = async (status: string, extra: Record<string, unknown>) => {
    const res = await fetch(`${base}/api/v1/statuses`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ status, visibility: extra.in_reply_to_id ? 'unlisted' : 'public', ...extra })
    });
    if (!res.ok) throw new Error(`Pixelfed ${res.status}: ${await res.text()}`);
    return (await res.json()) as { id: string; url: string };
  };

  const root = await create(body.slice(0, 500), { media_ids: [media.id] });
  // Las menciones van como comentarios de la foto.
  for (const chunk of chunkMentions(others, '@', 10, 450)) {
    await create(`Con ${chunk}`, { in_reply_to_id: root.id });
  }
  return { id: root.id, url: root.url };
}

/* ------------------------------------------------------------------ */
/* Telegram (canal o grupo)                                            */
/* ------------------------------------------------------------------ */

async function postTelegram(body: string, _own: null, others: string[], img?: string | null,
  chatEnv = 'TELEGRAM_CHAT_ID') {
  const send = telegram(env('TELEGRAM_BOT_TOKEN'));
  const chat_id = chatId(env(chatEnv));
  const call = (method: string, payload: Record<string, unknown>) => send(method, { chat_id, ...payload });

  let text = body;

  // Con imagen pública se manda como foto con pie (máx. 1024 caracteres).
  // Si Telegram no acepta la imagen (formato, tamaño…), sale solo el texto.
  const photo = img && /^https?:/.test(img) && text.length <= 1024
    ? await call('sendPhoto', { photo: img, caption: text }).catch((err) => { console.error('telegram foto', err); return null; })
    : null;
  const root = photo ?? await call('sendMessage', { text: text.slice(0, 4096) });

  for (const chunk of chunkMentions(others, '@', 20, 3500)) {
    await call('sendMessage', {
      text: `Con ${chunk}`,
      reply_parameters: { message_id: root.message_id },
      disable_notification: true
    });
  }
  return { message_id: root.message_id };
}

/* ------------------------------------------------------------------ */
/* 1. Redes                                                            */
/* ------------------------------------------------------------------ */

// Una bienvenida por pasada y al menos SOCIAL_MIN_GAP_MINUTES (15) entre
// una y otra, para no publicar varias seguidas (mastodon.art pide como mucho
// una cada diez minutos).
// Redes donde no se añaden comentarios con menciones (algunos servidores
// piden no automatizarlas).
const NO_MENTIONS = new Set(
  env('SOCIAL_NO_MENTIONS', '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
);

const MIN_GAP_MIN = Number(env('SOCIAL_MIN_GAP_MINUTES', '15')) || 15;
const CARD_WAIT_MIN = Number(env('CARD_WAIT_MINUTES', '30'));

type Poster = (b: string, own: null, o: string[]) => Promise<unknown>;

// Redes en las que se publica, si tienen su clave.
function socialNetworks(share: Share | null, picture: string | null, alt: string): Array<[string, () => boolean, Poster]> {
  return [
    ['bsky', () => !!(env('BSKY_HANDLE') && env('BSKY_APP_PASSWORD')),
      (b, own, o) => postBluesky(b, own, o, share, picture, alt)],
    ['mastodon', () => !!(env('MASTODON_URL') && env('MASTODON_TOKEN')),
      (b, own, o) => postMastodon(b, own, o, picture, alt)],
    ['pixelfed', () => !!(env('PIXELFED_URL') && env('PIXELFED_TOKEN')),
      (b, own, o) => postPixelfed(b, own, o, picture, alt)],
    ['telegram', () => !!(env('TELEGRAM_BOT_TOKEN') && env('TELEGRAM_CHAT_ID')),
      (b, own, o) => postTelegram(b, own, o, picture)],
    // El grupo «Bienvenida» de la comunidad, con el mismo bot. Cuenta como
    // red aparte: un fallo aquí no repite el canal ni al revés.
    ['telegram_welcome', () => !!(env('TELEGRAM_BOT_TOKEN') && env('TELEGRAM_WELCOME_CHAT_ID')),
      (b, own, o) => postTelegram(b, own, o, picture, 'TELEGRAM_WELCOME_CHAT_ID')]
  ];
}

// Texto final para una red: bienvenida + cuenta de la entidad, ajustado al
// límite de la red, y las cuentas que se mencionan en los comentarios.
async function composeFor(network: string, e: Record<string, any>, itemId: string, body: string, withPicture: boolean) {
  const field = network === 'telegram_welcome' ? 'telegram' : network; // misma cuenta de Telegram
  const noMentions = NO_MENTIONS.has(network) || NO_MENTIONS.has(field);
  const { data: handle } = await db.rpc('social_handle', { network: field, raw: e.data?.[field] ?? null });
  const own = ownLine(network, (handle as string | null) ?? null, e.data ?? null, noMentions);
  const limit = field === 'telegram' && !withPicture ? 4096 : LIMITS[field] ?? 500;
  const others = noMentions ? [] : (await mentionsFor(field, itemId)).map((m) => m.handle);
  return { text: fit(body, own, limit), own, limit, others, noMentions };
}

// Para el panel: cómo quedaría la bienvenida en cada red, sin publicar nada.
async function previewSocial(id: unknown) {
  const { data: a, error } = await db.from('announcements').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!a) return { error: 'No existe esa bienvenida' };
  const { data: e } = await db.from('public_items').select('*').eq('id', a.item_id).maybeSingle();
  if (!e) return { error: 'La ficha no es pública: no saldría en las redes' };
  const share = await sharePage(e);
  const picture = share?.image ?? imageUrl(e.img, env('SUPABASE_URL'));
  const text = withShareLink(a.body ?? '', a.item_id, share);
  const out = [];
  for (const [network, enabled] of socialNetworks(share, picture, '')) {
    const c = await composeFor(network, e, a.item_id, text, !!picture);
    out.push({
      network, enabled: enabled(), text: c.text, own: c.own, limit: c.limit,
      mentions: c.others.length, no_mentions: c.noMentions,
      image: network === 'bsky' && share ? share.image : picture,
      skipped: network === 'pixelfed' && !picture ? 'sin imagen' : null
    });
  }
  return { networks: out, card: !!share };
}

async function publishSocial() {
  // Aparta una bienvenida bajo candado (ver claim_social_announcement): así
  // no sale dos veces aunque coincidan el cron, GitHub y «Publicar ahora».
  const { data: due, error } = await db.rpc('claim_social_announcement', { min_gap_minutes: MIN_GAP_MIN });
  if (error) throw error;
  if (!due?.length) {
    const { data: pending } = await db.from('announcements').select('id', { count: 'exact', head: false })
      .eq('channel', 'social').eq('status', 'approved')
      .lte('scheduled_for', new Date().toISOString()).limit(1);
    return pending?.length ? [{ waiting: `última bienvenida hace menos de ${MIN_GAP_MIN} min` }] : [];
  }

  const report: unknown[] = [];

  for (const a of due ?? []) {
    const { data: e } = await db.from('public_items').select('*').eq('id', a.item_id).maybeSingle();
    if (!e) {
      await db.from('announcements').update({ status: 'skipped', published_at: null, error: 'La ficha ya no es pública' }).eq('id', a.id);
      continue;
    }

    // La imagen de la ficha en el mapa; si aún no está lista, la suya.
    const share = await sharePage(e);
    // La tarjeta (logo + mapa) se genera al publicar la web, cada 15 min.
    // Si aún no está, se espera hasta CARD_WAIT_MINUTES (40) desde la hora
    // prevista; luego sale con la imagen de la ficha, o sin imagen.
    const since = (Date.now() - new Date(a.scheduled_for ?? a.created_at ?? Date.now()).getTime()) / 60000;
    if (!share && env('SHARE_URL') && !DRY && since < CARD_WAIT_MIN) {
      await db.from('announcements').update({ published_at: null }).eq('id', a.id);
      // El horario de GitHub se retrasa horas: se pide publicar la web ya.
      const site = await requestPublish().catch((err) => ({ error: (err as Error).message }));
      report.push({ item_id: a.item_id, waiting: 'imagen de la ficha aún se está preparando (unos minutos)', site });
      continue;
    }
    const picture = share?.image ?? imageUrl(e.img, env('SUPABASE_URL'));
    const text = withShareLink(a.body ?? '', a.item_id, share);

    const results: Record<string, unknown> = { ...(a.results ?? {}) };
    const errors: string[] = [];
    const { data: t } = await db.from('item_types').select('label').eq('slug', e.type).maybeSingle();
    const alt = altText(e, t?.label);

    const networks = socialNetworks(share, picture, alt);
    for (const [network, enabled, post] of networks) {
      if (!enabled() || results[network]) continue; // ya publicado en un intento anterior
      try {
        const c = await composeFor(network, e, a.item_id, text, !!picture);
        results[network] = DRY
          ? { dry_run: true, text: c.text, mentions: c.others.length, share: share?.url ?? null }
          : await post(c.text, null, c.others);
      } catch (err) {
        errors.push(`${network}: ${(err as Error).message}`);
      }
    }

    if (DRY) {
      await db.from('announcements').update({ published_at: null }).eq('id', a.id);
    } else {
      await db.from('announcements').update({
        results,
        status: errors.length ? 'failed' : 'published',
        published_at: errors.length ? null : new Date().toISOString(),
        error: errors.join('\n') || null
      }).eq('id', a.id);
    }
    report.push({ item_id: a.item_id, results, errors });
  }

  return report;
}

/* ------------------------------------------------------------------ */
/* 2. Correo periódico (borrador en Brevo)                             */
/* ------------------------------------------------------------------ */

type NewsletterMode = 'auto' | 'force' | 'preview' | 'redo';

// Borrador anterior: la campaña a la que fueron las últimas fichas.
async function lastCampaign(saved: number | null): Promise<{ id: number; status: string } | null> {
  const { data, error } = await db.from('announcements').select('results')
    .eq('channel', 'newsletter').eq('status', 'published')
    .not('results->>brevo_campaign_id', 'is', null)
    .order('published_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  // Un boletín solo con actividades no deja fichas: su número está en los ajustes.
  const id = Number(saved ?? data?.results?.brevo_campaign_id);
  if (!id) return null;
  const res = await brevo(env('BREVO_API_KEY'), 'GET', `/emailCampaigns/${id}`);
  if (res.status === 404) return { id, status: 'deleted' };
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
  return { id, status: ((await res.json()) as { status: string }).status };
}

/**
 * auto     crea el borrador si han pasado los días de newsletter_interval_days
 * force    lo crea ya
 * redo     vuelve a escribir el último borrador, sobre la misma campaña de
 *          Brevo para que no quede duplicado, con sus fichas, las nuevas y la
 *          carta actual. Si ya se envió o está programado, no toca nada.
 * preview  devuelve lo que saldría con «redo» (o el siguiente boletín, si el
 *          último ya se envió) sin guardar nada; `draft` trae la carta sin guardar
 */
async function buildNewsletter(
  mode: NewsletterMode,
  draft: { intro?: string | null; subject?: string | null } = {}
) {
  const { data: settings, error: se } = await db.from('settings').select('*').single();
  if (se) throw se;

  const last = settings.newsletter_last_sent_at ? new Date(settings.newsletter_last_sent_at) : null;
  const intervalDays = settings.newsletter_interval_days ?? 14;
  const intervalMs = intervalDays * 86400000;
  if (mode === 'auto' && last && Date.now() - last.getTime() < intervalMs) {
    return { skipped: 'Aún no toca', next: new Date(last.getTime() + intervalMs).toISOString() };
  }

  const key = env('BREVO_API_KEY');
  let campaign: { id: number; status: string } | null = null;
  if (key && (mode === 'redo' || mode === 'preview')) {
    campaign = await lastCampaign(settings.newsletter_last_campaign_id);
    const reusable = !campaign || campaign.status === 'draft' || campaign.status === 'deleted';
    if (!reusable && mode === 'redo') {
      return { skipped: 'El último boletín ya se envió o está programado en Brevo: no se puede rehacer' };
    }
    if (!reusable) campaign = null;
  }

  const { data: queued, error } = await db
    .from('announcements')
    .select('id, item_id')
    .eq('channel', 'newsletter')
    .eq('status', 'approved');
  if (error) throw error;
  const rows = [...(queued ?? [])];
  if (campaign) {
    const { data: before, error: be } = await db.from('announcements').select('id, item_id')
      .eq('channel', 'newsletter').eq('status', 'published')
      .eq('results->>brevo_campaign_id', String(campaign.id));
    if (be) throw be;
    rows.push(...(before ?? []));
  }
  // Actividades de las próximas semanas: hasta el boletín siguiente y dos más.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Atlantic/Canary' }).format(new Date());
  const until = new Date(Date.now() + (intervalDays + 14) * 86400000).toISOString().slice(0, 10);
  const { data: activities, error: ace } = await db.from('public_activities').select('*')
    .eq('cancelled', false).gte('ends_on', today).lte('starts_on', until)
    .or(`open_ended.is.false,starts_on.gte.${today}`) // las que no tienen fin, solo hasta que empiezan
    .order('starts_on').order('starts_at', { nullsFirst: true }).limit(12);
  if (ace) throw ace;
  if (!rows.length && !activities?.length) return { skipped: 'No hay fichas ni actividades nuevas' };

  const ids = rows.map((q) => q.item_id);
  const { data: entities, error: ee } = await db.from('public_items').select('*').in('id', ids).order('name');
  if (ee) throw ee;
  const { data: types } = await db.from('item_types').select('slug, label');
  if (!entities?.length && !activities?.length) return { skipped: 'Las fichas en cola ya no son públicas' };

  // La carta sale en un solo boletín: el primero que se prepara tras escribirla.
  const usedIn = settings.newsletter_intro_campaign_id;
  const edited = mode === 'preview' && draft.intro !== undefined &&
    (draft.intro !== settings.newsletter_intro || draft.subject !== settings.newsletter_intro_subject);
  const fresh = edited || usedIn == null || usedIn === campaign?.id;
  const text = (mode === 'preview' && draft.intro !== undefined ? draft.intro : settings.newsletter_intro)?.trim();
  const intro: string | null = fresh && text ? text : null;
  const introSubject = (mode === 'preview' && draft.subject !== undefined ? draft.subject : settings.newsletter_intro_subject)?.trim();

  const site = env('SITE_NAME', 'Archipiélago Vivo');
  const subject = intro && introSubject
    ? introSubject
    : !entities.length
      ? `${site}: próximas actividades`
      : entities.length === 1
      ? `${site}: damos la bienvenida a ${entities[0].name}`
      : `${site}: ${entities.length} nuevas incorporaciones al mapa`;

  const from = env('MAIL_FROM');
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  const sender = m ? { name: m[1] || site, email: m[2] } : { name: site, email: from };

  const html = newsletterHtml({
    site,
    siteUrl: env('SITE_URL', 'https://archipielagovivo.org'),
    mapUrl: settings.public_map_url,
    signupUrl: env('SIGNUP_URL'),
    formUrl: env('FORM_URL'),
    contactEmail: sender.email,
    intervalDays,
    supabaseUrl: env('SUPABASE_URL'),
    intro,
    entities,
    activities: activities ?? [],
    agendaUrl: `${env('SITE_URL', 'https://archipielagovivo.org').replace(/\/+$/, '')}/agenda.html`,
    // deno-lint-ignore no-explicit-any
    typeLabel: Object.fromEntries((types ?? []).map((t: any) => [t.slug, t.label]))
  });

  if (mode === 'preview') {
    const { count, error: ce } = await db.rpc('newsletter_item_pending', {}, { count: 'exact', head: true });
    if (ce) throw ce;
    return { subject, html, entities: entities.length, activities: activities?.length ?? 0, intro: !!intro, contacts_pending: count ?? 0 };
  }
  if (DRY || !key) return { dry_run: true, subject, entities: ids, html_length: html.length };

  const lists: number[] = settings.newsletter_list_ids ?? [];
  const signups = await syncSignups(db, key, lists);
  await removeWithdrawn(db, key, lists);
  const contacts = await syncItemContacts(db, key, lists);

  // Sin scheduledAt: queda como borrador en Brevo, nadie recibe nada hasta que se envíe a mano.
  const payload = {
    name: `${subject} (${new Date().toISOString().slice(0, 10)})`,
    subject,
    sender,
    htmlContent: html,
    ...(lists.length ? { recipients: { listIds: lists } } : {})
  };
  const update = campaign?.status === 'draft' ? campaign.id : null;
  const res = update
    ? await brevo(key, 'PUT', `/emailCampaigns/${update}`, payload)
    : await brevo(key, 'POST', '/emailCampaigns', payload);
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
  const id = update ?? ((await res.json()) as { id: number }).id;

  const now = new Date().toISOString();
  const { error: ae } = await db.from('announcements')
    .update({ status: 'published', published_at: now, results: { brevo_campaign_id: id } })
    .in('id', rows.map((q) => q.id));
  if (ae) throw ae;
  const { error: ue } = await db.from('settings').update({
    newsletter_last_sent_at: now,
    newsletter_last_campaign_id: id,
    ...(intro ? { newsletter_intro_campaign_id: id } : {})
  }).eq('id', true);
  if (ue) throw ue;

  return { brevo_campaign_id: id, redone: !!update, subject, entities: ids, signups, contacts, lists: lists.length };
}

/* ------------------------------------------------------------------ */
/* 3. Agenda en Telegram                                               */
/* ------------------------------------------------------------------ */

async function publishAgenda() {
  const token = env('TELEGRAM_BOT_TOKEN');
  const chat = chatId(env('TELEGRAM_AGENDA_CHAT_ID'));
  if (!token || !chat) return { skipped: 'sin TELEGRAM_BOT_TOKEN o TELEGRAM_AGENDA_CHAT_ID' };
  if (DRY) return { dry_run: true };

  const site = env('SITE_URL', 'https://archipielagovivo.org').replace(/\/+$/, '');
  const today = canaryNow().slice(0, 10);
  const monthAgo = canaryNow(new Date(Date.now() - 30 * 86400000)).slice(0, 10);
  const posts = () => db.from('activity_posts');
  const shown = () => db.from('public_activities').select('*');
  // deno-lint-ignore no-explicit-any
  const ok = <T>({ data, error }: { data: T; error: any }) => { if (error) throw new Error(error.message); return data; };
  const tips = () => db.from('agenda_tips');
  // «Vía» quien puso el cartel en el grupo.
  const withVia = async (rows: Activity[]) => {
    const { data, error } = await tips().select('activity_id, via').eq('status', 'published').not('via', 'is', null);
    if (error) throw new Error(error.message);
    const via = new Map((data as { activity_id: number; via: string }[]).map((t) => [t.activity_id, t.via]));
    return rows.map((a) => via.has(a.id) ? { ...a, via: via.get(a.id) } : a);
  };
  const report = await syncAgenda({
    call: telegram(token), chat, supabaseUrl: env('SUPABASE_URL'),
    agendaUrl: `${site}/agenda.html`, blankImage: `${site}/android-chrome-512x512.png`,
    store: {
      posts: async () => ok(await posts().select('*').gte('ends_on', monthAgo).order('ends_on', { ascending: false }).limit(300)) as Post[],
      upcoming: async () => withVia(ok(await shown().gte('ends_on', today).order('starts_on').order('id')) as Activity[]),
      byId: async (ids) => withVia(ok(await shown().in('id', ids)) as Activity[]),
      claim: async (p) => (ok(await posts().upsert(p, { onConflict: 'activity_id', ignoreDuplicates: true }).select('activity_id')) ?? []).length > 0,
      update: async (id, patch) => { ok(await posts().update(patch).eq('activity_id', id)); },
      remove: async (id) => { ok(await posts().delete().eq('activity_id', id)); },
      tips: async () => {
        const rows = ok(await tips().select('id, activity_id, chat_id, message_id, more_ids, reply_id').eq('status', 'published').is('cleaned_at', null)) as
          { id: number; activity_id: number; chat_id: string; message_id: number; more_ids: number[]; reply_id: number | null }[];
        if (!rows.length) return [];
        const out = ok(await posts().select('activity_id').in('activity_id', rows.map((t) => t.activity_id)).not('message_id', 'is', null).eq('gone', false)) as { activity_id: number }[];
        const posted = new Set(out.map((p) => p.activity_id));
        return rows.filter((t) => posted.has(t.activity_id))
          .map((t) => ({ id: t.id, activity_id: t.activity_id, chat_id: t.chat_id, messages: [t.message_id, ...t.more_ids, ...(t.reply_id ? [t.reply_id] : [])] }));
      },
      cleaned: async (id) => { ok(await tips().update({ cleaned_at: new Date().toISOString() }).eq('id', id)); }
    }
  });
  if (report.errors.length) console.error('agenda', report.errors.join('; '));
  return report;
}

// La vista previa de cada actividad es una página fija, que se crea al publicar
// la web. El horario de GitHub se retrasa horas, así que se pide al cambiar algo.
async function requestSite() {
  const token = env('PUBLISH_TOKEN');
  const repo = env('PUBLISH_REPO');
  if (!token || !repo) return { skipped: 'sin PUBLISH_TOKEN' };
  const site = env('SITE_URL', 'https://archipielagovivo.org').replace(/\/+$/, '');
  const res = await fetch(`${site}/agenda/estado.json?t=${Date.now()}`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok && res.status !== 404) throw new Error(`agenda/estado.json: ${res.status}`);
  const built = res.ok ? await res.json() as Record<string, string> : {};
  const { data, error } = await db.from('public_activities').select('id, updated_at');
  if (error) throw new Error(error.message);
  if (!outdated(data ?? [], built)) return { up_to_date: true };
  return requestPublish();
}

// Lanza «Publicar la web» (publicar.yml). Tarda unos minutos: no se vuelve a
// pedir hasta pasados 15.
async function requestPublish() {
  const token = env('PUBLISH_TOKEN');
  const repo = env('PUBLISH_REPO');
  if (!token || !repo) return { skipped: 'sin PUBLISH_TOKEN' };
  const now = Date.now();
  const { data: claimed, error: e } = await db.from('settings').update({ site_requested_at: new Date(now).toISOString() })
    .eq('id', true).or(`site_requested_at.is.null,site_requested_at.lt.${new Date(now - 15 * 60_000).toISOString()}`).select('id');
  if (e) throw new Error(e.message);
  if (!claimed?.length) return { waiting: true };
  if (DRY) return { dry_run: true };
  const run = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/publicar.yml/dispatches`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'announce' },
    body: JSON.stringify({ ref: 'main' }),
    signal: AbortSignal.timeout(15000)
  });
  if (!run.ok) throw new Error(`GitHub ${run.status} al pedir la publicación`);
  return { requested: true };
}

/* ------------------------------------------------------------------ */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-notify-secret, apikey, authorization, x-client-info'
};

// Rol en el equipo de quien llama con sesión en el panel, o null.
async function staffRole(req: Request): Promise<string | null> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || !token.startsWith('eyJ')) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: row } = await db.from('staff').select('role').eq('user_id', data.user.id).maybeSingle();
  // El rol «agenda» no publica bienvenidas ni toca el boletín.
  return ['admin', 'verifier'].includes(row?.role) ? row!.role : null;
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: CORS });
    const secret = env('NOTIFY_SECRET');
    const bySecret = !!secret && req.headers.get('x-notify-secret') === secret;
    const role = bySecret ? null : await staffRole(req);
    if (!bySecret && !role) return new Response('Unauthorized', { status: 401, headers: CORS });
    const url = new URL(req.url);

    const out: Record<string, unknown> = { dry_run: DRY };
    try {
      if (!bySecret) {
        // Desde el panel: ver o rehacer el borrador del boletín (solo
        // administración, como los ajustes) o, sin acción, «Publicar ahora»,
        // que solo publica bienvenidas: el correo sigue su calendario.
        const body = await req.json().catch(() => ({})) as Record<string, unknown>;
        if (body.action === 'social_preview') {
          out.preview = await previewSocial(body.id);
          return Response.json(out, { headers: CORS });
        }
        if (body.action === 'newsletter_preview' || body.action === 'newsletter_redo') {
          if (role !== 'admin') return new Response('Forbidden', { status: 403, headers: CORS });
          const draft = 'intro' in body
            ? { intro: body.intro as string | null, subject: body.subject as string | null }
            : {};
          out.newsletter = await buildNewsletter(body.action === 'newsletter_redo' ? 'redo' : 'preview', draft);
        } else {
          out.social = await publishSocial();
        }
        return Response.json(out, { headers: CORS });
      }
      const only = url.searchParams.get('only'); // 'social' | 'newsletter' | 'agenda'
      if (only === 'agenda') {
        // Solo a petición: dos pasadas a la vez podrían avisar dos veces.
        // Que falle una cosa no impide la otra.
        out.agenda = await publishAgenda().catch((e) => ({ error: (e as Error).message }));
        out.web = await requestSite().catch((e) => ({ error: (e as Error).message }));
        return Response.json(out, { headers: CORS });
      }
      if (only !== 'newsletter') out.social = await publishSocial();
      if (only !== 'social') {
        if (!DRY) {
          const { data: st, error: ste } = await db.from('settings').select('newsletter_list_ids').single();
          if (ste) throw ste;
          out.withdrawn = await removeWithdrawn(db, env('BREVO_API_KEY'), st.newsletter_list_ids ?? []);
        }
        out.newsletter = await buildNewsletter(url.searchParams.get('force') === 'true' ? 'force' : 'auto');
      }
      return Response.json(out, { headers: CORS });
    } catch (err) {
      console.error('announce', err);
      return Response.json({ ...out, error: (err as Error).message }, { status: 500, headers: CORS });
    }
  });
}

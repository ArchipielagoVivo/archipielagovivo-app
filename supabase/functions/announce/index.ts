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
 *     el último envío. No lo envía: alguien lo revisa y lo envía desde Brevo.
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
 *   BREVO_API_KEY, MAIL_FROM            para el borrador del correo
 *   SITE_NAME                           nombre en el asunto del correo
 *   SHARE_URL                           páginas para compartir cada ficha (…/ficha/), con su imagen
 *   SOCIAL_NO_MENTIONS                  redes sin comentarios de menciones, p. ej. "pixelfed,mastodon"
 *                                       (la propia ficha se sigue mencionando si tiene cuenta)
 *   SOCIAL_MIN_GAP_MINUTES              minutos mínimos entre bienvenidas (por defecto 15)
 *   DRY_RUN                             "true" para no publicar nada (solo devuelve lo que haría)
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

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

const escapeHtml = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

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
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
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

async function postBluesky(body: string, ownHandle: string | null, others: string[], share: Share | null) {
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

  let main = body;
  if (ownHandle) main = `${main}\n\n@${ownHandle}`;
  if (main.length > 300) main = main.slice(0, 297) + '…';

  // Si la imagen falla, la bienvenida sale igual, solo con texto.
  const embed = share ? await bskyCard(s.accessJwt, share).catch((err) => { console.error('bsky card', err); }) : undefined;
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

async function postMastodon(body: string, ownHandle: string | null, others: string[]) {
  const base = env('MASTODON_URL').replace(/\/+$/, '');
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
      body: JSON.stringify({ status, in_reply_to_id: inReplyTo, visibility: inReplyTo ? 'unlisted' : 'public', language: 'es' })
    });
    if (!res.ok) throw new Error(`Mastodon ${res.status}: ${await res.text()}`);
    return (await res.json()) as { id: string; url: string };
  };

  let main = body;
  if (ownHandle) main = `${main}\n\n@${ownHandle}`;
  const root = await create(main.slice(0, 500));
  let parent = root.id;
  for (const chunk of chunkMentions(others, '@', 10, 450)) {
    parent = (await create(`Con ${chunk}`, parent)).id;
  }
  return { id: root.id, url: root.url };
}

/* ------------------------------------------------------------------ */
/* Pixelfed (API compatible con Mastodon; cada publicación lleva foto)  */
/* ------------------------------------------------------------------ */

// Texto alternativo de la imagen de una ficha. Sale de public_items, así que
// ya no lleva lugar si la ubicación es privada.
export function altText(e: Record<string, any>, typeLabel?: string | null): string {
  const place = [e.locality, e.area].filter(Boolean).join(', ');
  const who = (e.name || 'la ficha') + (typeLabel ? ` (${typeLabel.toLowerCase()})` : '');
  return `Imagen de ${who} en Archipiélago Vivo${place ? `, ${place}` : ''}.`.slice(0, 1000);
}

async function postPixelfed(body: string, ownHandle: string | null, others: string[], img?: string | null, alt?: string) {
  if (!img || !/^https?:/.test(img)) return { skipped: 'sin imagen' };
  const base = env('PIXELFED_URL').replace(/\/+$/, '');
  const auth = { authorization: `Bearer ${env('PIXELFED_TOKEN')}` };

  const pic = await fetch(img);
  if (!pic.ok) throw new Error(`Pixelfed: no se pudo descargar la imagen (${pic.status})`);
  const blob = await pic.blob();
  const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const form = new FormData();
  form.append('file', blob, `ficha.${ext}`);
  if (alt) form.append('description', alt);
  const up = await fetch(`${base}/api/v1/media`, { method: 'POST', headers: auth, body: form });
  if (!up.ok) throw new Error(`Pixelfed media ${up.status}: ${await up.text()}`);
  const media = (await up.json()) as { id: string };

  const create = async (status: string, extra: Record<string, unknown>) => {
    const res = await fetch(`${base}/api/v1/statuses`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ status, visibility: extra.in_reply_to_id ? 'unlisted' : 'public', ...extra })
    });
    if (!res.ok) throw new Error(`Pixelfed ${res.status}: ${await res.text()}`);
    return (await res.json()) as { id: string; url: string };
  };

  let main = body;
  if (ownHandle) main = `${main}\n\n@${ownHandle}`;
  const root = await create(main.slice(0, 500), { media_ids: [media.id] });
  // Las menciones van como comentarios de la foto.
  for (const chunk of chunkMentions(others, '@', 10, 450)) {
    await create(`Con ${chunk}`, { in_reply_to_id: root.id });
  }
  return { id: root.id, url: root.url };
}

/* ------------------------------------------------------------------ */
/* Telegram (canal o grupo)                                            */
/* ------------------------------------------------------------------ */

async function postTelegram(body: string, ownHandle: string | null, others: string[], img?: string | null) {
  const api = `https://api.telegram.org/bot${env('TELEGRAM_BOT_TOKEN')}`;
  const chat_id = env('TELEGRAM_CHAT_ID');
  const call = async (method: string, payload: Record<string, unknown>) => {
    const res = await fetch(`${api}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id, ...payload })
    });
    const json = await res.json() as { ok: boolean; result?: { message_id: number }; description?: string };
    if (!json.ok) throw new Error(`Telegram ${method}: ${json.description}`);
    return json.result!;
  };

  let text = body;
  if (ownHandle) text = `${text}\n\n@${ownHandle}`;

  // Con imagen pública se manda como foto con pie (máx. 1024 caracteres).
  const root = img && /^https?:/.test(img) && text.length <= 1024
    ? await call('sendPhoto', { photo: img, caption: text })
    : await call('sendMessage', { text: text.slice(0, 4096) });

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

async function publishSocial() {
  const { data: last } = await db
    .from('announcements')
    .select('published_at')
    .eq('channel', 'social')
    .not('published_at', 'is', null)
    .order('published_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last?.published_at && Date.now() - Date.parse(last.published_at) < MIN_GAP_MIN * 60_000) {
    return [{ waiting: `última bienvenida hace menos de ${MIN_GAP_MIN} min` }];
  }

  const { data: due, error } = await db
    .from('announcements')
    .select('id, item_id, body, results')
    .eq('channel', 'social')
    .eq('status', 'approved')
    .lte('scheduled_for', new Date().toISOString())
    .order('scheduled_for')
    .limit(1);
  if (error) throw error;

  const report: unknown[] = [];

  for (const a of due ?? []) {
    const { data: e } = await db.from('public_items').select('*').eq('id', a.item_id).maybeSingle();
    if (!e) {
      await db.from('announcements').update({ status: 'skipped', error: 'La ficha ya no es pública' }).eq('id', a.id);
      continue;
    }

    // La imagen de la ficha en el mapa; si aún no está lista, la suya.
    const share = await sharePage(e);
    const picture = share?.image ?? e.img;
    const text = withShareLink(a.body ?? '', a.item_id, share);

    const results: Record<string, unknown> = { ...(a.results ?? {}) };
    const errors: string[] = [];
    const { data: t } = await db.from('item_types').select('label').eq('slug', e.type).maybeSingle();
    const alt = altText(e, t?.label);

    const networks: Array<[string, () => boolean, (b: string, own: string | null, o: string[]) => Promise<unknown>]> = [
      ['bsky', () => !!(env('BSKY_HANDLE') && env('BSKY_APP_PASSWORD')),
        (b, own, o) => postBluesky(b, own, o, share)],
      ['mastodon', () => !!(env('MASTODON_URL') && env('MASTODON_TOKEN')), postMastodon],
      ['pixelfed', () => !!(env('PIXELFED_URL') && env('PIXELFED_TOKEN')),
        (b, own, o) => postPixelfed(b, own, o, picture, alt)],
      ['telegram', () => !!(env('TELEGRAM_BOT_TOKEN') && env('TELEGRAM_CHAT_ID')),
        (b, own, o) => postTelegram(b, own, o, picture)]
    ];

    for (const [network, enabled, post] of networks) {
      if (!enabled() || results[network]) continue; // ya publicado en un intento anterior
      try {
        const { data: own } = await db.rpc('social_handle', { network, raw: e.data?.[network] ?? null });
        const others = NO_MENTIONS.has(network)
          ? []
          : (await mentionsFor(network, a.item_id)).map((m) => m.handle);
        results[network] = DRY
          ? { dry_run: true, own, mentions: others.length, share: share?.url ?? null }
          : await post(text, (own as string | null) ?? null, others);
      } catch (err) {
        errors.push(`${network}: ${(err as Error).message}`);
      }
    }

    if (!DRY) {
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

function entityCard(e: Record<string, any>, mapUrl: string | null, typeLabel?: string): string {
  const place = [e.locality, e.area].filter(Boolean).join(', ');
  const summary = e.data?.mission || e.data?.description || '';
  const link = mapUrl ? `${mapUrl.replace(/\/+$/, '')}/?item=${encodeURIComponent(e.id)}` : '';
  const img = e.img && /^https?:/.test(e.img)
    ? `<img src="${escapeHtml(e.img)}" alt="${escapeHtml(altText(e, typeLabel))}" width="96" style="float:left;margin:0 16px 8px 0;border-radius:8px;max-width:96px">`
    : '';
  return `
    <div style="margin:0 0 24px;overflow:hidden">
      ${img}
      <h3 style="margin:0 0 4px">${escapeHtml(e.name)}</h3>
      <p style="margin:0 0 6px;color:#5f665f">${escapeHtml([typeLabel, place].filter(Boolean).join(' · '))}</p>
      ${summary ? `<p style="margin:0 0 6px">${escapeHtml(summary)}</p>` : ''}
      ${link ? `<p style="margin:0"><a href="${escapeHtml(link)}">Ver su ficha en el mapa</a></p>` : ''}
    </div>`;
}

async function buildNewsletterDraft(force = false) {
  const { data: settings, error: se } = await db.from('settings').select('*').single();
  if (se) throw se;

  const last = settings.newsletter_last_sent_at ? new Date(settings.newsletter_last_sent_at) : null;
  const intervalMs = (settings.newsletter_interval_days ?? 14) * 86400000;
  if (!force && last && Date.now() - last.getTime() < intervalMs) {
    return { skipped: 'Aún no toca', next: new Date(last.getTime() + intervalMs).toISOString() };
  }

  const { data: queued, error } = await db
    .from('announcements')
    .select('id, item_id')
    .eq('channel', 'newsletter')
    .eq('status', 'approved');
  if (error) throw error;
  if (!queued?.length) return { skipped: 'No hay fichas nuevas' };

  const ids = queued.map((q) => q.item_id);
  const { data: entities } = await db.from('public_items').select('*').in('id', ids).order('name');
  const { data: types } = await db.from('item_types').select('slug, label');
  const typeLabel = Object.fromEntries((types ?? []).map((t: any) => [t.slug, t.label]));
  if (!entities?.length) return { skipped: 'Las fichas en cola ya no son públicas' };

  const site = env('SITE_NAME', 'Archipiélago Vivo');
  const subject = entities.length === 1
    ? `${site}: damos la bienvenida a ${entities[0].name}`
    : `${site}: ${entities.length} nuevas incorporaciones al mapa`;

  // Bloque pensado para pegarse en la plantilla del correo quincenal.
  const html = `
    <h2>Nuevas incorporaciones al mapa</h2>
    <p>Desde el último correo se han sumado ${entities.length === 1 ? 'esta ficha' : `estas ${entities.length} fichas`}:</p>
    ${entities.map((e) => entityCard(e, settings.public_map_url, typeLabel[e.type])).join('\n')}`;

  if (DRY || !env('BREVO_API_KEY')) {
    return { dry_run: true, subject, entities: ids, html_length: html.length };
  }

  const from = env('MAIL_FROM');
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  const sender = m ? { name: m[1] || site, email: m[2] } : { name: site, email: from };

  const res = await fetch('https://api.brevo.com/v3/emailCampaigns', {
    method: 'POST',
    headers: { 'api-key': env('BREVO_API_KEY'), 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      name: `${subject} (${new Date().toISOString().slice(0, 10)})`,
      subject,
      sender,
      htmlContent: `<html><body style="font-family:system-ui,sans-serif;max-width:640px;margin:auto">${html}</body></html>`,
      ...(settings.newsletter_list_ids?.length ? { recipients: { listIds: settings.newsletter_list_ids } } : {})
      // Sin scheduledAt: queda como borrador en Brevo, nadie recibe nada hasta que se envíe a mano.
    })
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
  const campaign = (await res.json()) as { id: number };

  const now = new Date().toISOString();
  await db.from('announcements')
    .update({ status: 'published', published_at: now, results: { brevo_campaign_id: campaign.id } })
    .in('id', queued.map((q) => q.id));
  await db.from('settings').update({ newsletter_last_sent_at: now }).eq('id', true);

  return { brevo_campaign_id: campaign.id, subject, entities: ids };
}

/* ------------------------------------------------------------------ */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-notify-secret, apikey, authorization, x-client-info'
};

// ¿La petición viene de alguien del equipo con sesión en el panel?
async function isStaffRequest(req: Request): Promise<boolean> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || !token.startsWith('eyJ')) return false;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return false;
  const { data: row } = await db.from('staff').select('user_id').eq('user_id', data.user.id).maybeSingle();
  return !!row;
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: CORS });
    const secret = env('NOTIFY_SECRET');
    const bySecret = !!secret && req.headers.get('x-notify-secret') === secret;
    // Desde el panel («Publicar ahora») solo se publican bienvenidas: el
    // correo sigue su calendario.
    const byStaff = !bySecret && await isStaffRequest(req);
    if (!bySecret && !byStaff) return new Response('Unauthorized', { status: 401, headers: CORS });
    const url = new URL(req.url);
    const only = byStaff ? 'social' : url.searchParams.get('only'); // 'social' | 'newsletter'
    const force = bySecret && url.searchParams.get('force') === 'true';

    const out: Record<string, unknown> = { dry_run: DRY };
    try {
      if (only !== 'newsletter') out.social = await publishSocial();
      if (only !== 'social') out.newsletter = await buildNewsletterDraft(force);
      return Response.json(out, { headers: CORS });
    } catch (err) {
      console.error('announce', err);
      return Response.json({ ...out, error: (err as Error).message }, { status: 500, headers: CORS });
    }
  });
}

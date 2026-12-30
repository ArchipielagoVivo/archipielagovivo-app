/**
 * event-follow · Edge Function
 *
 * Seguir una actividad de la agenda con el bot de Telegram. «Seguir por
 * Telegram» abre t.me/<bot>?start=a<id> y, al pulsar «Iniciar», Telegram llama
 * aquí (webhook) con su cabecera secreta.
 *
 *  POST {action:"send"}    envía los avisos pendientes (activity_updates).
 *  POST {action:"setup"}   conecta el bot con esta función. Lo llama el despliegue.
 *
 * Las dos piden x-notify-secret.
 *
 * En el grupo de la agenda, lee los carteles que alguien pone (tips.ts).
 *
 * Secretos: TELEGRAM_BOT_TOKEN, NOTIFY_SECRET, SITE_URL. Para los carteles,
 * además TELEGRAM_AGENDA_CHAT_ID, CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_AI_TOKEN.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';
import { canaryToday } from '../event-draft/page.ts';
import { askReader, dataUrl, readAnswer, readerKeys, request } from '../event-draft/poster.ts';
import { chatId, telegram, TelegramError, telegramPhoto } from '../_shared/telegram.ts';
import { type Activity, ALLOWED_UPDATES, answer, askMessage, COMMANDS, type Follows, isPast, sendEvent, type TelegramUpdate, unreachable, type Update, updateMessage } from './bot.ts';
import { type GroupMessage, takeTip, type Tips } from './tips.ts';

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

const json = (body: unknown, status = 200) => Response.json(body, { status });
const agendaUrl = () => `${env('SITE_URL', 'https://archipielagovivo.org').replace(/\/+$/, '')}/agenda.html`;
const telegramSite = () => ({ agendaUrl: agendaUrl(), supabaseUrl: env('SUPABASE_URL') });
// deno-lint-ignore no-explicit-any
type Db = any;

async function shown(db: Db, id: number): Promise<Activity | null> {
  const { data, error } = await db.from('public_activities').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

const canFollow = (a: Activity) => !isPast(a, canaryToday()) && a.notice !== 'cancelled';

const MAX_PER_CHAT = 50;
const PER_SECOND = 25;         // Telegram admite unos 30 mensajes por segundo en total
const RUN_MS = 90_000;         // la función tiene un tiempo máximo: lo que quede, en la pasada siguiente

// La cabecera secreta del webhook, sin gastar otro secreto. Solo admite letras y números.
async function hookSecret(): Promise<string> {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`event-follow:${env('NOTIFY_SECRET')}`));
  return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function botFollows(db: Db): Follows {
  const table = () => db.from('activity_follows');
  return {
    async activity(id) {
      const a = Number.isSafeInteger(id) ? await shown(db, id) : null;
      return a && canFollow(a) ? a : null;
    },
    async add(id, chat) {
      const { count, error } = await table().select('id', { count: 'exact', head: true }).eq('chat_id', chat).neq('activity_id', id);
      if (error) throw error;
      if ((count ?? 0) >= MAX_PER_CHAT) return false;
      const { error: ue } = await table().upsert({ activity_id: id, chat_id: chat },
        { onConflict: 'activity_id,chat_id', ignoreDuplicates: true });
      if (ue) throw ue;
      return true;
    },
    async drop(chat, id) {
      const q = table().delete().eq('chat_id', chat);
      const { error } = await (id === undefined ? q : q.eq('activity_id', id));
      if (error) throw error;
    },
    async sent(id, chat, message) {
      const { error } = await table().update({ last_message: message }).eq('activity_id', id).eq('chat_id', chat);
      if (error) throw error;
    },
    async list(chat) {
      const { data, error } = await table().select('activity_id').eq('chat_id', chat);
      if (error) throw error;
      if (!data.length) return [];
      const { data: rows, error: re } = await db.from('public_activities').select('*').in('id', data.map((r: Db) => r.activity_id));
      if (re) throw re;
      return rows;
    },
    async rate(id, chat, attended, stars) {
      const { data, error } = await db.rpc('save_activity_feedback', { p_activity: id, p_chat: chat, p_attended: attended, p_stars: stars ?? null });
      if (error) throw error;
      return data;
    },
    async awaitComment(id, chat, message) {
      const { error } = await table().update({ comment_message: message }).eq('activity_id', id).eq('chat_id', chat);
      if (error) throw error;
    },
    async comment(chat, message, text) {
      const { data, error } = await db.rpc('save_activity_comment', { p_chat: chat, p_message: message, p_comment: text });
      if (error) throw error;
      return data;
    }
  };
}

async function groupTip(db: Db, m: GroupMessage) {
  const keys = readerKeys(env);
  if (!keys) return;
  const token = env('TELEGRAM_BOT_TOKEN');
  const today = canaryToday();
  const table = () => db.from('agenda_tips');
  const tips: Tips = {
    async claim(t) {
      const { data, error } = await db.rpc('claim_agenda_tip', { p_chat: String(t.chat), p_message: t.message, p_group: t.group, p_file: t.file, p_unique: t.unique, p_via: t.via });
      if (error) throw error;
      return data;
    },
    async save(id, draft, reply) {
      const { error } = await table().update({ draft, reply_id: reply, status: 'pending' }).eq('id', id).neq('status', 'published');
      if (error) throw error;
    },
    async drop(id) {
      const { error } = await table().delete().eq('id', id);
      if (error) throw error;
    }
  };
  await takeTip(m, {
    call: telegram(token), tips, group: chatId(env('TELEGRAM_AGENDA_CHAT_ID')), today,
    async read(file, caption) {
      const image = dataUrl('image/jpeg', await telegramPhoto(token, file));
      const res = await askReader(keys, request(image, caption, [], [], today));
      if (!res.ok) { await res.body?.cancel(); throw new Error(`Workers AI ${res.status}`); }
      return readAnswer(await res.json(), [], [], today);
    }
  });
}

// El botón de la web sale cuando esto ha guardado el nombre del bot.
async function setup(db: Db): Promise<Response> {
  const save = async (name: string | null) => {
    const { error } = await db.from('settings').update({ follow_bot: name }).eq('id', true);
    if (error) throw error;
  };
  if (!env('TELEGRAM_BOT_TOKEN')) { await save(null); return json({ skipped: 'sin TELEGRAM_BOT_TOKEN' }); }
  const call = telegram(env('TELEGRAM_BOT_TOKEN'));
  const url = `${env('SUPABASE_URL')}/functions/v1/event-follow`;
  const now = await call('getWebhookInfo', {});
  // Si el bot ya contesta por otro sitio, no se le quita.
  if (now.url && now.url !== url) { await save(null); return json({ error: 'El bot ya está conectado a otro servicio. Seguir por Telegram queda apagado.' }, 409); }
  await call('setWebhook', { url, secret_token: await hookSecret(), allowed_updates: ALLOWED_UPDATES });
  await call('setMyCommands', { commands: COMMANDS, scope: { type: 'all_private_chats' } });
  const me = await call('getMe', {});
  await save(me.username);
  return json({ ok: true, bot: me.username });
}

// → cuántos se han enviado, y si ha dado tiempo a todos.
async function deliver(db: Db, a: Activity, u: Update, until: number): Promise<{ total: number; done: boolean }> {
  const call = telegram(env('TELEGRAM_BOT_TOKEN'));
  const message = updateMessage(a, u, telegramSite());
  let total = 0;
  for (;;) {
    const { data, error } = await db.from('activity_follows').select('id, chat_id, last_message').eq('activity_id', a.id)
      .lt('last_update', u.id).order('id').limit(PER_SECOND);
    if (error) throw error;
    if (!data.length) return { total, done: true };
    if (Date.now() > until) return { total, done: false };
    const pause = new Promise((r) => setTimeout(r, 1000));
    const sent = await Promise.allSettled(data.map((f: Db) => sendEvent(call, f.chat_id, message, f.last_message)));
    const ids = (test: (r: PromiseSettledResult<unknown>) => boolean) => data.filter((_: Db, i: number) => test(sent[i])).map((f: Db) => f.id);
    const gone = ids((r) => r.status === 'rejected' && unreachable(r.reason));
    // La siguiente novedad de este evento responderá a este mensaje.
    const saved = await Promise.all(data.map((f: Db, i: number) => {
      const r = sent[i];
      return r.status === 'fulfilled' ? db.from('activity_follows').update({ last_update: u.id, last_message: r.value }).eq('id', f.id) : null;
    }).filter(Boolean));
    const bad = saved.find((r: Db) => r.error);
    if (bad) throw bad.error;
    if (gone.length) {
      const { error } = await db.from('activity_follows').delete().in('id', gone);
      if (error) throw error;
    }
    total += saved.length;
    const failed = sent.find((r) => r.status === 'rejected' && !unreachable(r.reason)) as PromiseRejectedResult | undefined;
    if (failed) {
      if (failed.reason instanceof TelegramError && failed.reason.code === 429) return { total, done: false }; // va muy rápido
      throw failed.reason;
    }
    await pause;
  }
}

// A quienes seguían lo que terminó ayer: si fueron y qué tal. → cuántos.
async function askHowItWent(db: Db, until: number): Promise<number> {
  const call = telegram(env('TELEGRAM_BOT_TOKEN'));
  const shownById = new Map<number, Activity | null>();
  let total = 0;
  while (Date.now() < until) {
    const { data, error } = await db.rpc('claim_follow_asks', { p_limit: PER_SECOND });
    if (error) throw error;
    if (!data.length) break;
    const pause = new Promise((r) => setTimeout(r, 1000));
    for (const f of data) if (!shownById.has(f.activity_id)) shownById.set(f.activity_id, await shown(db, f.activity_id));
    let stop: unknown = null;
    await Promise.all(data.map(async (f: Db) => {
      const a = shownById.get(f.activity_id);
      if (!a) return;
      const row = () => db.from('activity_follows');
      try {
        const message = await sendEvent(call, f.chat_id, askMessage(a, telegramSite()), f.last_message);
        total++;
        await row().update({ last_message: message }).eq('id', f.id);
      } catch (err) {
        if (unreachable(err)) { await row().delete().eq('id', f.id); return; }
        await row().update({ asked_at: null }).eq('id', f.id);   // se le pregunta en la pasada siguiente
        stop = err;
      }
    }));
    if (stop) { console.error('event-follow preguntas', (stop as Error).message); break; }
    await pause;
  }
  return total;
}

async function sendPending(db: Db): Promise<Response> {
  const out: Array<{ id: number; recipients: number }> = [];
  const until = Date.now() + RUN_MS;
  while (Date.now() < until) {
    const { data, error } = await db.rpc('claim_activity_update');
    if (error) throw error;
    const u = data?.[0] as Update | undefined;
    if (!u) break;
    // Si falla, se reintenta en 10 minutos.
    const a = await shown(db, u.activity_id);        // null: retirada mientras tanto
    const { total, done } = a ? await deliver(db, a, u, until) : { total: 0, done: true };
    const recipients = (u.recipients ?? 0) + total;
    const { error: ue } = await db.from('activity_updates')
      .update({ recipients, ...(done ? { sent_at: new Date().toISOString() } : { claimed_at: null }) }).eq('id', u.id);
    if (ue) throw ue;
    if (!done) return json({ ok: true, sent: out, pending: u.id });
    out.push({ id: u.id, recipients });
  }
  return json({ ok: true, sent: out, asked: await askHowItWent(db, until) });
}

if (import.meta.main) {
  const db = createClient(env('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false } });
  Deno.serve(async (req) => {
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    const secret = env('NOTIFY_SECRET');
    const hook = req.headers.get('x-telegram-bot-api-secret-token');
    const known = !!secret && (hook !== null ? hook === await hookSecret() : req.headers.get('x-notify-secret') === secret);
    if (!known) return json({ error: 'Unauthorized' }, 401);
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: 'json' }, 400); }
    if (hook !== null) {
      // Siempre 200: si no, Telegram repite el mismo mensaje durante horas.
      const call = telegram(env('TELEGRAM_BOT_TOKEN'));
      const update = body as TelegramUpdate;
      try {
        if (update.message && update.message.chat.type !== 'private') await groupTip(db, update.message as unknown as GroupMessage);
        else await answer(update, { call, follows: botFollows(db), site: telegramSite(), today: canaryToday() });
      } catch (err) {
        console.error('event-follow bot', (err as Error).message);
        const chat = (update.message ?? update.callback_query?.message)?.chat;
        if (chat?.type === 'private') await call('sendMessage', { chat_id: chat.id, text: 'No ha funcionado. Prueba otra vez dentro de un rato.' }).catch(() => { /* tampoco */ });
      }
      return json({ ok: true });
    }
    try {
      if (body?.action === 'send') return await sendPending(db);
      if (body?.action === 'setup') return await setup(db);
      return json({ error: 'action' }, 400);
    } catch (err) {
      console.error('event-follow', err);
      return json({ error: 'No ha funcionado.' }, 500);
    }
  });
}

// Seguir una actividad con el bot de Telegram: lo que contesta en privado y
// cómo son los avisos. Sin base de datos: se le pasa (Follows).
// Todo llega al mismo chat, así que cada mensaje empieza por el nombre de su
// evento, con fecha, lugar y cartel, y responde al anterior de ese evento.
import { activityUrl, activityWhen, escapeHtml, imageUrl } from '../announce/newsletter.ts';
import { type TelegramCall, TelegramError } from '../_shared/telegram.ts';

// deno-lint-ignore no-explicit-any
export type Activity = Record<string, any>;     // fila de public_activities
type Kind = 'news' | 'cancelled' | 'postponed' | 'resumed' | 'dated';
export type Update = { id: number; activity_id: number; kind: Kind; body: string | null; extra: string | null; recipients?: number | null };

export type Follows = {
  activity(id: number): Promise<Activity | null>;             // solo si se puede seguir
  add(id: number, chat: number): Promise<boolean>;            // false: ya sigue demasiadas
  sent(id: number, chat: number, message: number): Promise<void>;
  drop(chat: number, id?: number): Promise<void>;             // sin id, todas
  list(chat: number): Promise<Activity[]>;                    // las que siguen en la agenda
  // Qué tal fue. false: ya no lo sigue o no se le preguntó.
  rate(id: number, chat: number, attended: boolean, stars?: number): Promise<boolean>;
  awaitComment(id: number, chat: number, message: number): Promise<void>;
  comment(chat: number, message: number, text: string): Promise<boolean>;
};
export type Site = { agendaUrl: string; supabaseUrl: string };
// Lo que se usa de https://core.telegram.org/bots/api#update
export type TelegramUpdate = {
  message?: { text?: string; chat: { id: number; type: string }; reply_to_message?: { message_id: number } };
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number; type: string } } };
  my_chat_member?: { chat: { id: number; type: string }; new_chat_member: { status: string } };
};

export const ALLOWED_UPDATES = ['message', 'callback_query', 'my_chat_member'];
export const COMMANDS = [
  { command: 'mis_eventos', description: 'Ver los eventos que sigues' },
  { command: 'parar', description: 'Dejar de seguirlos todos' }
];
const MAX_LIST = 20;          // caben en un mensaje

const html = { parse_mode: 'HTML' };
const button = (text: string, callback_data: string) => ({ text, callback_data });
const keyboard = (rows: unknown[][]) => ({ reply_markup: { inline_keyboard: rows } });
const refused = (e: unknown) => e instanceof TelegramError && e.code === 400;

/** Ya no se le puede escribir: bloqueó el bot o borró la cuenta. */
export const unreachable = (e: unknown) => e instanceof TelegramError
  && (e.code === 403 || /chat not found|user is deactivated|PEER_ID_INVALID/i.test(e.message));

export const isPast = (a: Activity, today: string) => a.ends_on < today && a.notice !== 'postponed';

const place = (a: Activity) => a.mode === 'online' ? 'Online'
  : [...new Set([a.address, a.locality, a.area].filter(Boolean))].join(', ') + (a.mode === 'hybrid' ? ' · También online' : '');
const header = (a: Activity) => {
  const off = a.notice === 'cancelled' || a.notice === 'postponed';
  return `<b>${escapeHtml(a.title)}</b>\n🗓 ${off ? 'Iba a ser: ' : ''}${escapeHtml(activityWhen(a, true))}${a.starts_at && a.mode !== 'in_person' ? ' (hora de Canarias)' : ''}\n📍 ${escapeHtml(place(a))}`;
};

/** Un mensaje sobre un evento, con su cartel (y su banda) y sus botones. */
export function eventMessage(a: Activity, parts: Array<string | null | false>, site: Site) {
  const text = [header(a), ...parts].filter(Boolean).join('\n\n');
  const img = a.notice_img ?? a.img;
  return {
    text, photo: img ? imageUrl(img, site.supabaseUrl) as string : null,
    ...keyboard([[{ text: 'Ver evento', url: activityUrl(site.agendaUrl, a.path) }, button('Dejar de seguir', `leave:${a.id}`)]])
  };
}
export type EventMessage = ReturnType<typeof eventMessage>;

const HEAD: Record<Kind, [string, string]> = {
  news: ['📣 <b>Novedad</b>', ''],
  cancelled: ['❌ <b>Cancelado</b>', 'Ya no se hace.'],
  postponed: ['⏳ <b>Aplazado</b>', 'Todavía no hay fecha nueva: te la mandaremos cuando la pongan.'],
  resumed: ['✅ <b>Sigue adelante</b>', 'Al final sí se hace, en la fecha prevista.'],
  dated: ['🗓 <b>Nueva fecha</b>', 'Ya tiene fecha nueva.']
};

/** Un solo mensaje con todo: el aviso o la novedad y lo que es solo para quienes lo siguen. */
export function updateMessage(a: Activity, u: Update, site: Site): EventMessage {
  const [label, lead] = HEAD[u.kind];
  return eventMessage(a, [
    `${label}${lead && `\n${lead}`}`,
    u.body && escapeHtml(u.kind === 'news' ? u.body : `Motivo: ${u.body}`),
    u.extra && `🔒 <b>Solo para quienes lo siguen</b>\n${escapeHtml(u.extra)}`
  ], site);
}

const askRow = (id: number) => [button('Sí fui', `went:${id}`), button('No pude ir', `missed:${id}`)];
const starRow = (id: number) => [1, 2, 3, 4, 5].map((n) => button(`${n} ⭐`, `star:${id}:${n}`));

/** Al día siguiente: si fue y qué le pareció. */
export function askMessage(a: Activity, site: Site): EventMessage {
  const m = eventMessage(a, ['💬 <b>¿Qué tal fue?</b>\nTu respuesta es privada: la ven quien organiza y el equipo de Archipiélago Vivo, sin saber que es tuya.'], site);
  return { ...m, ...keyboard([askRow(a.id)]) } as EventMessage;
}

// Lo que cuenta para el límite de Telegram: el texto sin las etiquetas.
const visible = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&(?:lt|gt|amp|quot|#39);/g, '.').length;

/** Con cartel. Un pie de foto admite 1024 letras: si no cabe, el cartel va como vista previa del texto. */
export async function sendEvent(call: TelegramCall, chat: number, m: EventMessage, reply?: number | null): Promise<number> {
  const base = {
    chat_id: chat, ...html, reply_markup: m.reply_markup,
    // Si borró el mensaje anterior, sale suelto.
    ...(reply ? { reply_parameters: { message_id: reply, allow_sending_without_reply: true } } : {})
  };
  if (m.photo && visible(m.text) <= 1024) {
    try {
      return (await call('sendPhoto', { ...base, photo: m.photo, caption: m.text })).message_id;
    } catch (e) {
      if (!refused(e) || unreachable(e)) throw e;             // si no admite la imagen, sale sin ella
    }
  }
  const link_preview_options = m.photo ? { url: m.photo, prefer_large_media: true, show_above_text: true } : { is_disabled: true };
  return (await call('sendMessage', { ...base, text: m.text, link_preview_options })).message_id;
}

/** Contesta a lo que llega en privado. Lo de los grupos no lo mira. */
export async function answer(u: TelegramUpdate, o: { call: TelegramCall; follows: Follows; site: Site; today: string }): Promise<void> {
  const chat = (u.message ?? u.callback_query?.message ?? u.my_chat_member)?.chat;
  if (!chat || chat.type !== 'private') return;
  const { call, follows, site, today } = o;
  const plain = { ...html, link_preview_options: { is_disabled: true } };
  const say = (text: string, rows: unknown[][] = []) => call('sendMessage', { chat_id: chat.id, text, ...plain, ...(rows.length ? keyboard(rows) : {}) });
  const agenda = [[{ text: 'Ver la agenda', url: site.agendaUrl }]];

  if (u.my_chat_member) {                                     // bloqueó el bot
    if (u.my_chat_member.new_chat_member.status === 'kicked') await follows.drop(chat.id);
    return;
  }

  async function follow(id: number) {
    const a = await follows.activity(id);
    if (!a) return say('Ese evento ya no se puede seguir.', agenda);
    if (!await follows.add(a.id, chat!.id)) return say('Ya sigues muchos eventos. Deja alguno en /mis_eventos y vuelve a probar.');
    const message = await sendEvent(call, chat!.id, eventMessage(a, [
      '🔔 <b>Ya sigues este evento</b>\nTe escribiré aquí si hay novedades, o si se cancela o se aplaza. Cuando termine, te preguntaré qué tal. Quien organiza ve cuántas personas lo siguen, no quiénes son.',
      'Todos los que sigues: /mis_eventos'
    ], site));
    // Las novedades responderán a este mensaje.
    await follows.sent(a.id, chat!.id, message);
  }

  // Los próximos, por fecha, con los aplazados; aparte, los pasados del último mes.
  type View = 'next' | 'past' | 'pick';
  async function mine(view: View) {
    const all = (await follows.list(chat!.id)).sort((a, b) => a.starts_on.localeCompare(b.starts_on) || a.id - b.id);
    const next = all.filter((a) => !isPast(a, today));
    const past = all.filter((a) => isPast(a, today)).reverse();
    const rows = view === 'past' ? past : next;
    const shown = rows.slice(0, MAX_LIST);
    const more = rows.length > shown.length ? `\n\nY ${rows.length - shown.length} más.` : '';
    if (!all.length) return { text: 'No sigues ningún evento. Elige uno en la agenda y pulsa «Seguir por Telegram».', rows: agenda as unknown[][] };
    if (view === 'pick' && next.length) {
      return { text: `Toca el que quieras dejar de seguir.${more}`, rows: [...shown.map((a) => [button(`✕ ${a.title}`.slice(0, 60), `pick:${a.id}`)]), [button('← Volver', 'mine:next')]] };
    }
    const state = (a: Activity) => a.notice === 'postponed' ? 'Aplazado, sin fecha nueva' : (a.notice === 'cancelled' ? 'Cancelado. Iba a ser: ' : '') + activityWhen(a, true);
    const lines = shown.map((a) => `<a href="${escapeHtml(activityUrl(site.agendaUrl, a.path))}">${escapeHtml(a.title)}</a>\n${escapeHtml(state(a))}`);
    return {
      text: `<b>${view === 'past' ? 'Eventos pasados que seguías' : 'Próximos eventos que sigues'}</b>\n\n${lines.join('\n\n') || 'Ninguno.'}${more}${view === 'past' ? '\n\nSalen los del último mes.' : ''}`,
      rows: view === 'past' ? [[button('← Próximos', 'mine:next')]]
        : [next.length ? [button('Dejar de seguir alguno', 'mine:pick')] : [], past.length ? [button(`Pasados (${past.length})`, 'mine:past')] : []].filter((r) => r.length)
    };
  }

  const q = u.callback_query;
  if (q) {
    const [what, arg, extra] = (q.data ?? '').split(':');
    const at = { chat_id: chat.id, message_id: q.message!.message_id };
    const id = Number(arg);
    const off = what === 'leave' || what === 'pick';
    if ((off || what === 'follow') && !Number.isSafeInteger(id)) return;
    if (off) await follows.drop(chat.id, id);
    await call('answerCallbackQuery', { callback_query_id: q.id, ...(off ? { text: 'Ya no lo sigues.' } : {}) }).catch(() => { /* llegó tarde */ });
    const buttons = (rows: unknown[][]) => call('editMessageReplyMarkup', { ...at, ...keyboard(rows) }).catch(() => { /* ya estaba así o es antiguo */ });
    if (['went', 'missed', 'star', 'ask'].includes(what)) {
      const stars = what === 'star' ? Number(extra) : undefined;
      if (!Number.isSafeInteger(id) || (stars !== undefined && ![1, 2, 3, 4, 5].includes(stars))) return;
      if (what === 'ask') { await buttons([askRow(id)]); return; }
      if (!await follows.rate(id, chat.id, what !== 'missed', stars)) { await say('Ya no puedo guardar tu respuesta, porque no sigues ese evento.'); return; }
      const change = button('Cambiar la respuesta', `ask:${id}`);
      if (what === 'went') await buttons([starRow(id), [change]]);
      else if (what === 'missed') await buttons([[button('No pude ir ✓ Cambiar', `ask:${id}`)]]);
      else {
        await buttons([[button(`${'★'.repeat(stars!)}${'☆'.repeat(5 - stars!)} Cambiar`, `ask:${id}`)]]);
        const sent = await call('sendMessage', {
          chat_id: chat.id, text: '¡Gracias! Si quieres añadir un comentario, responde a este mensaje. Lo leerán quien organiza y el equipo, sin tu nombre.',
          reply_parameters: { message_id: at.message_id, allow_sending_without_reply: true },
          reply_markup: { force_reply: true, input_field_placeholder: 'Comentario (opcional)' }
        });
        await follows.awaitComment(id, chat.id, sent.message_id);
      }
      return;
    }
    if (what === 'follow') await follow(id);
    else if (what === 'leave') await call('editMessageReplyMarkup', { ...at, ...keyboard([[button('Volver a seguirlo', `follow:${id}`)]]) }).catch(() => { /* mensaje antiguo */ });
    else if (what === 'pick' || what === 'mine') {
      const m = await mine(what === 'pick' ? 'pick' : arg === 'past' || arg === 'pick' ? arg : 'next');
      await call('editMessageText', { ...at, text: m.text, ...plain, ...keyboard(m.rows) }).catch((e) => { if (!/not modified/i.test(e.message)) throw e; });
    }
    return;
  }

  const text = u.message?.text?.trim() ?? '';
  const start = text.match(/^\/start a(\d{1,15})$/);
  if (start) { await follow(Number(start[1])); return; }
  if (/^\/parar\b/.test(text)) {
    await follows.drop(chat.id);
    await say('Hecho: ya no sigues ningún evento y tu chat ya no está guardado.');
    return;
  }
  const reply = u.message?.reply_to_message?.message_id;
  if (reply && text && !text.startsWith('/') && await follows.comment(chat.id, reply, text)) {
    await say('Guardado, gracias. Para cambiarlo, vuelve a responder al mismo mensaje.');
    return;
  }
  const m = await mine('next');
  await say(m.text, m.rows);
}

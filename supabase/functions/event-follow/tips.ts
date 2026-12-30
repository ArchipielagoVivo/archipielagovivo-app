// Carteles que alguien pone en el grupo de la agenda: se leen y, si anuncian un
// evento por venir, quedan pendientes en el panel. Aquí no se publica ni se
// borra nada; lo hace announce cuando el equipo lo aprueba.
import type { Draft } from '../event-draft/page.ts';
import type { TelegramCall } from '../_shared/telegram.ts';

type User = { is_bot?: boolean; username?: string; first_name?: string; last_name?: string };
type Photo = { file_id: string; file_unique_id: string; width: number; height: number };
export type GroupMessage = {
  message_id: number; chat: { id: number; type: string; username?: string };
  from?: User; sender_chat?: { id: number }; is_automatic_forward?: boolean;
  photo?: Photo[]; caption?: string; media_group_id?: string;
};
export type Tips = {
  claim(m: { chat: number; message: number; group: string | null; file: string; unique: string; via: string | null }): Promise<number | null>;
  save(id: number, draft: Draft, reply: number | null): Promise<void>;
  drop(id: number): Promise<void>;
};

/** `group`: el de la agenda, como id o @nombre. */
export const inGroup = (chat: GroupMessage['chat'], group: string) => !!group
  && (String(chat.id) === group || (!!chat.username && `@${chat.username}`.toLowerCase() === group.toLowerCase()));

const MAX_SIDE = 1400;
/** La foto más grande que no pasa de lo que se envía a leer. */
export const bestPhoto = (sizes: Photo[]) => {
  const bySize = [...sizes].sort((a, b) => b.width * b.height - a.width * a.height);
  return bySize.find((p) => Math.max(p.width, p.height) <= MAX_SIDE) ?? bySize.at(-1)!;
};

export const senderName = (m: GroupMessage) => m.sender_chat || !m.from ? null
  : m.from.username ? `@${m.from.username}` : [m.from.first_name, m.from.last_name].filter(Boolean).join(' ').slice(0, 130) || null;

export const THANKS = '¡Gracias! Lo he pasado al equipo de Archipiélago Vivo para la agenda. Si lo publica, saldrá aquí con «Vía» y tu nombre o usuario de Telegram, y quitaré este mensaje para que no esté repetido. Si prefieres que no, dilo aquí.';

export async function takeTip(m: GroupMessage, o: {
  call: TelegramCall; tips: Tips; group: string; today: string;
  read(file: string, caption: string): Promise<Draft | null>;
}): Promise<'other' | 'known' | 'ignored' | 'pending'> {
  // Ni otros grupos, ni otros bots, ni lo que llega solo desde un canal.
  if (!m.photo?.length || !inGroup(m.chat, o.group) || m.is_automatic_forward || (m.from?.is_bot && !m.sender_chat)) return 'other';
  const photo = bestPhoto(m.photo);
  const id = await o.tips.claim({ chat: m.chat.id, message: m.message_id, group: m.media_group_id ?? null, file: photo.file_id, unique: photo.file_unique_id, via: senderName(m) });
  if (id === null) return 'known';
  let draft: Draft | null;
  try { draft = await o.read(photo.file_id, m.caption ?? ''); } catch (e) { await o.tips.drop(id); throw e; }
  // Una foto cualquiera, o el cartel de algo que ya pasó.
  if (!draft?.title || !draft.starts_on || (draft.ends_on ?? draft.starts_on) < o.today) { await o.tips.drop(id); return 'ignored'; }
  // Guardado antes de contestar: si no se puede contestar, el equipo lo ve igual.
  await o.tips.save(id, draft, null);
  const reply = await o.call('sendMessage', {
    chat_id: m.chat.id, text: THANKS, disable_notification: true,
    reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true }
  }).catch(() => null);
  if (reply) await o.tips.save(id, draft, reply.message_id);
  return 'pending';
}

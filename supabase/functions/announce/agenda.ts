// La agenda en el grupo de Telegram: cada actividad es un mensaje que se
// corrige cuando la actividad cambia, para que nunca quede un dato viejo.
import { TelegramError, type TelegramCall } from '../_shared/telegram.ts';
import { BY_TEAM, activityUrl, activityWhen, escapeHtml, imageUrl } from './newsletter.ts';

// deno-lint-ignore no-explicit-any
export type Activity = Record<string, any>;     // fila de public_activities
export type Post = {
  activity_id: number; chat_id: string; message_id: number | null; photo: boolean; img: string | null;
  body: string; facts: Facts; ends_on: string; gone: boolean;
};
export type Facts = { when: string; mode: string; place: string; join_url: string; cancelled: boolean; notice?: string | null };
export type Tip = { id: number; activity_id: number; chat_id: string; messages: number[] };
export type Store = {
  posts(): Promise<Post[]>;                      // las que aún se vigilan
  upcoming(): Promise<Activity[]>;               // visibles y sin terminar
  byId(ids: number[]): Promise<Activity[]>;      // visibles, terminadas o no
  claim(p: Post): Promise<boolean>;              // false si ya estaba apartada
  update(id: number, patch: Partial<Post>): Promise<void>;
  remove(id: number): Promise<void>;
  // Carteles que alguien puso en el grupo y cuya actividad ya ha salido en él.
  tips(): Promise<Tip[]>;
  cleaned(id: number): Promise<void>;
};

// Se espera a que pasen unos minutos sin cambios, para juntar las correcciones
// que se hacen justo después de publicar. Cancelar o retirar no espera.
export const QUIET_MIN = 10;
const MAX_NEW = 5; // mensajes nuevos por pasada
export const RETIRED = 'Esta actividad se ha retirado de la agenda.';

const MODES: Record<string, string> = { in_person: 'Presencial', online: 'Online', hybrid: 'Presencial y online' };
// Cancelada o aplazada. Lo guardado antes de los avisos solo trae `cancelled`.
const noticeOf = (a: Activity | Facts): string | null => a.notice ?? (a.cancelled ? 'cancelled' : null);
const picture = (a: Activity | null): string | null => a?.notice_img ?? a?.img ?? null; // con la banda, si la lleva
const why = (a: Activity) => a.notice_text ? ` ${escapeHtml(String(a.notice_text).replace(/([^.!?…])$/, '$1.'))}` : '';
const place = (a: Activity) => a.mode === 'online' ? '' : [...new Set([a.address, a.locality, a.area].filter(Boolean))].join(', ');

// Se guardan con el mensaje: si cambia cómo se escribe aquí una fecha, saldría
// un aviso de cambio en todas las actividades ya publicadas.
export const facts = (a: Activity): Facts => ({
  when: activityWhen(a, true), mode: a.mode, place: place(a),
  join_url: a.mode === 'in_person' ? '' : a.join_url ?? '', cancelled: a.cancelled, notice: noticeOf(a)
});

export function message(a: Activity, agendaUrl: string): string {
  const cost = a.cost === 'paid' ? a.price : a.cost === 'donation' ? 'Aportación voluntaria' : 'Gratis';
  // Online no siempre es una videoconferencia: puede ser una publicación o una convocatoria.
  const join = a.call_link === 'public' ? `: <a href="${escapeHtml(a.join_url)}">enlace para conectarse</a>`
    : a.call_link === 'later' ? ': el enlace se da al apuntarse' : '';
  const text = String(a.description ?? '').trim();
  // Con imagen, Telegram admite 1024 caracteres en total.
  const short = text.length > 350 ? text.slice(0, 350).replace(/\s+\S*$/, '').replace(/[\s,;:]+$/, '').replace(/([^.!?…])$/, '$1…') : text;
  return [
    noticeOf(a) && (noticeOf(a) === 'postponed' ? `⏳ <b>APLAZADA</b>${why(a)} Fecha nueva por confirmar.` : `❌ <b>CANCELADA</b>${why(a) && `.${why(a)}`}`),
    `<b>${escapeHtml(a.title)}</b>`,
    a.kind && escapeHtml(a.kind),
    `🗓 ${escapeHtml(activityWhen(a, true))}${a.starts_at && a.mode !== 'in_person' ? ' (hora de Canarias)' : ''}`,
    place(a) && `📍 ${escapeHtml(place(a))}`,
    a.mode !== 'in_person' && `💻 ${a.mode === 'hybrid' ? 'También online' : 'Online'}${join}`,
    `🎟 ${escapeHtml(cost)}`,
    `Organiza: ${escapeHtml(a.item_name)}`,
    !a.item_id && `<i>${BY_TEAM}</i>`,
    a.via && `Vía ${escapeHtml(a.via)}`,
    short && `\n${escapeHtml(short)}`,
    `\n<a href="${escapeHtml(activityUrl(agendaUrl, a.path))}">Ver en la agenda</a>`
  ].filter(Boolean).join('\n');
}

/** Lo que hay que avisar entre una versión y otra; null si nada importante. */
export function changes(before: Facts, now: Facts, a: Activity): string | null {
  const name = `<b>${escapeHtml(a.title)}</b>`;
  const [was0, is] = [noticeOf(before), noticeOf(now)];
  if (is) {
    return was0 === is ? null : is === 'postponed' ? `⏳ Se aplaza ${name}, que iba a ser: ${escapeHtml(now.when)}.${why(a)} Fecha nueva por confirmar.`
      : `❌ Se ha cancelado ${name} (${escapeHtml(now.when)}).${why(a)}`;
  }
  const was = (v: string) => v ? ` (antes: ${escapeHtml(v)})` : '';
  const lines = [
    before.when !== now.when && `🗓 Nueva fecha u hora: ${escapeHtml(now.when)}${was(before.when)}`,
    before.mode !== now.mode && `Ahora es: ${MODES[now.mode]}${was(MODES[before.mode])}`,
    now.place && before.place !== now.place && `📍 Nuevo lugar: ${escapeHtml(now.place)}${was(before.place)}`,
    now.join_url && before.join_url !== now.join_url && `💻 <a href="${escapeHtml(now.join_url)}">Nuevo enlace para conectarse</a>`
  ].filter(Boolean);
  if (was0) lines.unshift(was0 === 'postponed' && before.when !== now.when ? 'Ya tiene fecha nueva.' : 'Al final sí se hace.');
  return lines.length ? [`Cambios en ${name}:`, ...lines].join('\n') : null;
}

/** ¿Ha terminado? `now` es la hora de Canarias, «AAAA-MM-DD HH:MM». */
export const isOver = (a: Activity, now: string) =>
  `${a.ends_on} ${a.ends_at ? a.ends_at.slice(0, 5) : '23:59'}` < now;

export const canaryNow = (d = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Atlantic/Canary', dateStyle: 'short', timeStyle: 'short' }).format(d);

/**
 * ¿Hay que publicar la web para que cada actividad tenga al día su página para
 * compartir? `built` es agenda/estado.json: { id: updated_at }.
 */
export function outdated(rows: Activity[], built: Record<string, string>, now = Date.now()): boolean {
  const changed = rows.filter((a) => built[a.id] !== a.updated_at);
  if (changed.some((a) => now - Date.parse(a.updated_at) < 2 * 60_000)) return false; // puede venir otra corrección
  const ids = new Set(rows.map((a) => String(a.id)));
  return changed.length > 0 || Object.keys(built).some((id) => !ids.has(id));
}

const same = (a: Facts, b: Facts) => (Object.keys(b) as (keyof Facts)[]).every((k) => a[k] === b[k]);
const missing = (e: unknown) => e instanceof TelegramError && /message to (edit|be replied|reply|delete) not found|MESSAGE_ID_INVALID/i.test(e.message);
const refused = (e: unknown) => e instanceof TelegramError && e.code === 400;

export async function syncAgenda(o: {
  store: Store; call: TelegramCall; chat: string; agendaUrl: string; supabaseUrl: string;
  blankImage: string; // sustituye al cartel de una actividad retirada
  now?: Date;
}) {
  const { store, call, chat, agendaUrl, supabaseUrl, blankImage } = o;
  const now = o.now ?? new Date();
  const local = canaryNow(now);
  const quiet = (a: Activity) => now.getTime() - Date.parse(a.updated_at) >= QUIET_MIN * 60_000;
  const html = { parse_mode: 'HTML' };
  const plain = { ...html, link_preview_options: { is_disabled: true } };
  const report = { posted: 0, edited: 0, replied: 0, removed: 0, errors: [] as string[] };
  // Que una falle no detiene al resto; se reintenta en la siguiente pasada.
  const attempt = async (id: number, f: () => Promise<unknown>) => {
    try { await f(); } catch (e) { report.errors.push(`actividad ${id}: ${(e as Error).message}`); }
  };

  /** false si el mensaje se ha borrado para que salga otra vez. */
  async function edit(p: Post, a: Activity | null, body: string): Promise<boolean> {
    const at = { chat_id: p.chat_id, message_id: p.message_id };
    const img = picture(a);
    const media = img ? img !== p.img && imageUrl(img, supabaseUrl) : !a && p.photo && blankImage;
    let photo = p.photo;
    let done = false;
    if (media) {
      try {
        await call('editMessageMedia', { ...at, media: { type: 'photo', media, caption: body, ...html } });
        photo = done = true;
      } catch (e) {
        if (!refused(e) || missing(e)) throw e;
        // No admite la imagen nueva: con la vieja no puede quedarse, así que sale otra vez.
        if (a && p.photo && !a.cancelled && !isOver(a, local) && await erase(p)) { known.delete(p.activity_id); return false; }
      }
    }
    if (!done) {
      try {
        await (p.photo ? call('editMessageCaption', { ...at, caption: body, ...html }) : call('editMessageText', { ...at, text: body, ...plain }));
      } catch (e) {
        if (!/message is not modified/i.test((e as Error).message)) throw e;
      }
    }
    await store.update(p.activity_id, { body, img, photo, ...(a ? { ends_on: a.ends_on } : {}) });
    report.edited++;
    return true;
  }

  // Un bot solo puede borrar mensajes de menos de 48 horas.
  async function erase(p: Post): Promise<boolean> {
    try {
      await call('deleteMessage', { chat_id: p.chat_id, message_id: p.message_id });
    } catch (e) {
      if (!refused(e)) throw e;
      if (!missing(e)) return false;
    }
    await store.remove(p.activity_id);
    return true;
  }

  const posts = await store.posts();
  const shown = new Map((posts.length ? await store.byId(posts.map((p) => p.activity_id)) : []).map((a) => [a.id, a]));
  const known = new Set(posts.map((p) => p.activity_id));

  for (const p of posts) {
    if (p.gone || p.message_id === null) continue;
    await attempt(p.activity_id, async () => {
      const a = shown.get(p.activity_id);
      try {
        if (!a) {
          if (p.body === RETIRED) return;
          if (await erase(p)) report.removed++;
          else { await edit(p, null, RETIRED); report.removed++; }
          return;
        }
        const body = message(a, agendaUrl);
        const next = facts(a);
        const urgent = noticeOf(a) !== null && noticeOf(a) !== noticeOf(p.facts);
        if (!urgent && !quiet(a)) return;
        if (p.img && !a.img && p.photo && !isOver(a, local) && !a.cancelled && same(p.facts, next) && await erase(p)) {
          // Se ha quitado la imagen: un mensaje con foto no puede quedarse sin ella, así que sale otra vez.
          known.delete(p.activity_id);
          return;
        }
        if ((body !== p.body || picture(a) !== p.img) && !await edit(p, a, body)) return;
        if (!same(p.facts, next)) {
          const text = isOver(a, local) ? null : changes(p.facts, next, a);
          if (text) {
            await call('sendMessage', { chat_id: p.chat_id, text, ...plain, reply_parameters: { message_id: p.message_id } });
            report.replied++;
          }
          await store.update(p.activity_id, { facts: next });
        }
      } catch (e) {
        if (!missing(e)) throw e;
        await store.update(p.activity_id, { gone: true });
      }
    });
  }

  const fresh = (await store.upcoming()).filter((a) => !known.has(a.id) && !a.cancelled && quiet(a) && !isOver(a, local));
  for (const a of fresh.slice(0, MAX_NEW)) {
    await attempt(a.id, async () => {
      const body = message(a, agendaUrl);
      const p: Post = { activity_id: a.id, chat_id: chat, message_id: null, photo: false, img: a.img ?? null, body, facts: facts(a), ends_on: a.ends_on, gone: false };
      // Se aparta antes de enviar: mejor un mensaje de menos que dos iguales.
      if (!await store.claim(p)) return;
      let sent: { message_id: number } | null = null;
      try {
        if (a.img) {
          try {
            sent = await call('sendPhoto', { chat_id: chat, photo: imageUrl(a.img, supabaseUrl), caption: body, ...html });
            p.photo = true;
          } catch (e) {
            if (!refused(e)) throw e; // si no admite la imagen, sale sin ella
          }
        }
        sent ??= await call('sendMessage', { chat_id: chat, text: body, ...plain });
      } catch (e) {
        await store.remove(a.id);
        throw e;
      }
      await store.update(a.id, { message_id: sent!.message_id, photo: p.photo });
      report.posted++;
    });
  }

  // El original se quita solo cuando el nuevo ya está en el grupo.
  for (const t of await store.tips()) {
    await attempt(t.activity_id, async () => {
      let left: Error | null = null;
      for (const message_id of t.messages) {
        try { await call('deleteMessage', { chat_id: t.chat_id, message_id }); } catch (e) {
          if (!refused(e)) throw e;             // no contesta: en la pasada siguiente
          if (!missing(e)) left = e as Error;   // no se deja borrar: se queda
        }
      }
      await store.cleaned(t.id);
      if (left) throw left;
    });
  }
  return report;
}

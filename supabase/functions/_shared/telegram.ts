// Llamadas a la API de bots de Telegram.

export class TelegramError extends Error {
  code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

// deno-lint-ignore no-explicit-any
export type TelegramCall = (method: string, payload: Record<string, unknown>) => Promise<any>;

/**
 * El grupo o canal, como lo espera Telegram. Vale el id (-100…), @nombre o el
 * enlace de cualquiera de sus mensajes (t.me/c/123…/5 si es privado).
 */
export function chatId(value: string): string {
  const v = value.trim();
  const own = v.match(/^(?:https?:\/\/)?t\.me\/c\/(\d+)(?:\/|$)/i);
  if (own) return `-100${own[1]}`;
  const open = v.match(/^(?:https?:\/\/)?t\.me\/(?:s\/)?([a-z]\w{3,})(?:\/|$)/i);
  return open ? `@${open[1]}` : v;
}

/**
 * Los errores de red de fetch llevan la dirección, y la dirección lleva la
 * clave del bot. Como los registros de la difusión son públicos, aquí solo se
 * deja pasar lo que responde Telegram.
 */
export const telegram = (token: string): TelegramCall => async (method, payload) => {
  let json: { ok: boolean; result?: unknown; description?: string; error_code?: number };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000)
    });
    json = await res.json();
  } catch {
    throw new TelegramError(`Telegram ${method}: no responde`, 0);
  }
  if (!json.ok) throw new TelegramError(`Telegram ${method}: ${json.description}`, json.error_code ?? 0);
  return json.result;
};

/** Una foto enviada en Telegram. Su dirección lleva la clave del bot: no sale de aquí. */
export async function telegramPhoto(token: string, fileId: string, max = 3_000_000): Promise<Uint8Array> {
  const { file_path } = await telegram(token)('getFile', { file_id: fileId });
  let bytes: Uint8Array;
  try {
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${file_path}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) { await res.body?.cancel(); throw new Error(); }
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new TelegramError('Telegram: no se ha podido descargar la foto', 0);
  }
  if (bytes.length > max || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new TelegramError('Telegram: la foto no vale', 400);
  return bytes;
}

/* =====================================================================
 * ARCHIPIÉLAGO VIVO · Texto de la bienvenida en cada red
 *
 * A la bienvenida se le añade una línea con la cuenta de la entidad:
 *   · en la misma red, su usuario como mención: @usuario (Telegram),
 *     @usuario@servidor (Mastodon, Pixelfed), @usuario.bsky.social;
 *   · si en esa red no se mencionan cuentas (SOCIAL_NO_MENTIONS), su
 *     perfil como enlace;
 *   · si no tiene cuenta en esa red, el enlace a otra de sus redes públicas,
 *     primero las que usamos (Telegram, Mastodon, Bluesky, Pixelfed).
 * Solo se usan las redes que la ficha publica (los datos de public_items).
 * Luego se ajusta el texto al límite de cada red sin cortar los enlaces.
 * ===================================================================== */

export const LABELS: Record<string, string> = {
  telegram: 'Telegram', mastodon: 'Mastodon', bsky: 'Bluesky', pixelfed: 'Pixelfed',
  instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads', x: 'X',
  tiktok: 'TikTok', youtube: 'YouTube', linkedin: 'LinkedIn', github: 'GitHub'
};

// Orden en que se busca otra red cuando no hay cuenta en la que se publica.
export const FALLBACK_ORDER = ['telegram', 'mastodon', 'bsky', 'pixelfed',
  'instagram', 'facebook', 'threads', 'x', 'tiktok', 'youtube', 'linkedin', 'github'];

// Caracteres por publicación. Telegram: 1024 con foto, 4096 sin ella.
export const LIMITS: Record<string, number> = { bsky: 300, mastodon: 500, pixelfed: 500, telegram: 1024 };

const SIMPLE: Record<string, (h: string) => string> = {
  telegram: (h) => `https://t.me/${h}`,
  bsky: (h) => `https://bsky.app/profile/${h}`,
  instagram: (h) => `https://instagram.com/${h}`,
  facebook: (h) => `https://facebook.com/${h}`,
  threads: (h) => `https://www.threads.net/@${h}`,
  x: (h) => `https://x.com/${h}`,
  tiktok: (h) => `https://www.tiktok.com/@${h}`,
  github: (h) => `https://github.com/${h}`
};

// Enlace al perfil a partir de lo que escribió la ficha (URL o usuario).
export function profileUrl(network: string, raw: unknown): string | null {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  if (/^https?:\/\/\S+$/i.test(v)) return v;
  if (network === 'mastodon' || network === 'pixelfed') {
    const m = v.match(/^@?([A-Za-z0-9_.]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})$/);
    return m ? `https://${m[2].toLowerCase()}/@${m[1]}` : null;
  }
  const h = v.replace(/^@/, '');
  if (network === 'bsky') return /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(h) ? SIMPLE.bsky(h.toLowerCase()) : null;
  const build = SIMPLE[network];
  return build && /^[A-Za-z0-9_.]+$/.test(h) ? build(h) : null;
}

/**
 * Línea con la cuenta de la entidad para la red `network`.
 * `handle`: su usuario en esa red, ya limpio (RPC social_handle), o null.
 * `data`: los datos públicos de la ficha.
 */
export function ownLine(network: string, handle: string | null, data: Record<string, unknown> | null,
  linkOnly: boolean): string | null {
  if (handle && !linkOnly) return `@${handle}`;
  const field = network === 'telegram_welcome' ? 'telegram' : network;
  const same = profileUrl(field, data?.[field]) ?? (handle ? profileUrl(field, handle) : null);
  if (same) return `Su perfil en ${LABELS[field] ?? field}: ${same}`;
  for (const other of FALLBACK_ORDER) {
    if (other === field) continue;
    const url = profileUrl(other, data?.[other]);
    if (url) return `Su perfil en ${LABELS[other]}: ${url}`;
  }
  return null;
}

const HAS_URL = /https?:\/\/\S+/;
// Bluesky cuenta grafemas; aquí se cuentan puntos de código (algo más
// estricto con los emojis compuestos, nunca se pasa).
export const len = (s: string) => [...s].length;

/**
 * Junta el texto y la línea de la cuenta y lo ajusta a `limit`. Si sobra,
 * acorta el párrafo más largo que no lleve enlaces (la misión) con «…»;
 * los enlaces y la línea de la cuenta no se cortan.
 */
export function fit(body: string, own: string | null, limit: number): string {
  const suffix = own ? `\n\n${own}` : '';
  const paras = body.split('\n\n');
  const total = () => len(paras.join('\n\n') + suffix);
  while (total() > limit) {
    let best = -1;
    paras.forEach((p, i) => {
      if (!HAS_URL.test(p) && len(p) > 1 && (best < 0 || len(p) > len(paras[best]))) best = i;
    });
    if (best < 0) break;
    const chars = [...paras[best].replace(/…$/, '')];
    const keep = Math.max(0, chars.length - (total() - limit) - 1);
    paras[best] = keep > 0 ? chars.slice(0, keep).join('').trimEnd() + '…' : '';
    if (!paras[best]) paras.splice(best, 1);
  }
  const out = paras.join('\n\n') + suffix;
  return len(out) > limit ? [...out].slice(0, limit - 1).join('') + '…' : out;
}

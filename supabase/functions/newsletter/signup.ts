// Partes sin red del alta: qué se pide, los textos y los enlaces.

export type Purpose = 'newsletter' | 'community';

// Los mismos textos que enseña la página: quedan guardados como constancia.
export const CONSENT: Record<Purpose, string> = {
  newsletter: 'Quiero recibir por correo las novedades de Archipiélago Vivo.',
  community: 'Quiero entrar en la comunidad de Telegram de Archipiélago Vivo.'
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function cleanEmail(raw: unknown): string | null {
  const v = String(raw ?? '').trim().toLowerCase();
  return v.length <= 254 && /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[a-z0-9-]{2,}$/.test(v) ? v : null;
}

// Sin `purposes` es una página anterior, que solo ofrecía el boletín.
export function cleanPurposes(raw: unknown): Purpose[] {
  if (raw === undefined) return ['newsletter'];
  const list = Array.isArray(raw) ? raw : [];
  return (['newsletter', 'community'] as const).filter((p) => list.includes(p));
}

// deno-lint-ignore no-explicit-any
export function communityLinks(settings: any): Array<{ kind: 'group' | 'channel'; url: string }> {
  return ([['group', settings?.telegram_group_url], ['channel', settings?.telegram_channel_url]] as const)
    .filter(([, url]) => /^https:\/\//i.test(String(url ?? '')))
    .map(([kind, url]) => ({ kind, url: String(url) }));
}

export function confirmationMail(site: string, link: string, purposes: Purpose[], days: number) {
  const what = [
    purposes.includes('newsletter') && `recibir por correo las novedades de ${site}`,
    purposes.includes('community') && 'entrar en su comunidad de Telegram'
  ].filter(Boolean).join(' y ');
  const intro = `Alguien ha usado esta dirección para ${what}. Si has sido tú, confírmalo aquí:`;
  const after = purposes.includes('community') ? 'Al confirmar verás el enlace para entrar en la comunidad.' : '';
  const outro = `Si no has sido tú, no hagas nada: no te apuntaremos. El enlace vale ${days} días.`;
  return {
    subject: `Confirma tu suscripción a ${site}`,
    text: ['Hola:', `${intro}\n${link}`, after, outro, site].filter(Boolean).join('\n\n'),
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;line-height:1.55;color:#1d2b2f">
<p>Hola:</p>
<p>${esc(intro)}</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#0f5c6e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Confirmar</a></p>
${after ? `<p>${esc(after)}</p>\n` : ''}<p>${esc(outro)}</p>
<p>${esc(site)}</p></div>`
  };
}

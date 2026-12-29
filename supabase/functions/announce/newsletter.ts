// Contenido del boletín por correo: carta, fichas y pie.

export const escapeHtml = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// Texto alternativo de la imagen de una ficha. Sale de public_items, así que
// ya no lleva lugar si la ubicación es privada.
// deno-lint-ignore no-explicit-any
export function altText(e: Record<string, any>, typeLabel?: string | null): string {
  const place = [e.locality, e.area].filter(Boolean).join(', ');
  const who = (e.name || 'la ficha') + (typeLabel ? ` (${typeLabel.toLowerCase()})` : '');
  return `Imagen de ${who} en Archipiélago Vivo${place ? `, ${place}` : ''}.`.slice(0, 1000);
}

// Las imágenes que sube el equipo o el formulario se guardan como ruta del
// bucket («ID/logo.png»); las importadas, como dirección completa.
// La puso el equipo a nombre de quien no está en el mapa.
export const BY_TEAM = 'Añadido por el equipo de Archipiélago Vivo';

export function imageUrl(img: string | null | undefined, supabaseUrl: string, bucket = 'item-images'): string | null {
  if (!img) return null;
  if (/^https?:\/\//i.test(img)) return img;
  return `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/${bucket}/` +
    img.split('/').map(encodeURIComponent).join('/');
}

const LINK = 'color:#0f5c6e;font-weight:600';

/**
 * Carta escrita en el panel, con un formato mínimo: párrafos separados por
 * una línea en blanco, «## título», «- lista», **negrita** y [texto](enlace).
 * Los huecos {map_url}, {form_url} y {signup_url} se cambian por su dirección.
 */
export function letterHtml(text: string, urls: Record<string, string>): string {
  const inline = (s: string) => escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, `<a href="$2" style="${LINK}">$1</a>`);
  const filled = text.replace(/\r\n?/g, '\n').replace(/\{([a-z_]+)\}/g, (m, k) => urls[k] ?? m);

  const out: string[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p style="margin:0 0 16px">${para.map(inline).join('<br>')}</p>`);
    if (list.length) out.push(`<ul style="margin:0 0 16px;padding-left:20px">${list.map((l) => `<li style="margin:0 0 6px">${inline(l)}</li>`).join('')}</ul>`);
    para = [];
    list = [];
  };
  for (const raw of filled.split('\n')) {
    const line = raw.trim();
    const title = line.match(/^##\s+(.+)$/);
    const item = line.match(/^[-*]\s+(.+)$/);
    if (!line) flush();
    else if (title) { flush(); out.push(`<h2 style="margin:24px 0 8px;font-size:19px;line-height:1.3">${inline(title[1])}</h2>`); }
    else if (item) { if (para.length) flush(); list.push(item[1]); }
    else { if (list.length) flush(); para.push(line); }
  }
  flush();
  return out.join('\n');
}

export type NewsletterInput = {
  site: string;
  siteUrl: string;
  mapUrl: string | null;
  signupUrl: string;
  formUrl: string;
  contactEmail: string;
  intervalDays: number;
  supabaseUrl: string;
  intro: string | null;
  // deno-lint-ignore no-explicit-any
  entities: Record<string, any>[];
  typeLabel: Record<string, string>;
  // Próximas de la agenda (public_activities), ya ordenadas.
  // deno-lint-ignore no-explicit-any
  activities?: Record<string, any>[];
  agendaUrl?: string;
};

// Las fechas son días de Canarias: en UTC no cambian.
const DAY = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const SHORT = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const time = (t: string) => t.slice(0, 5);
// deno-lint-ignore no-explicit-any
const hours = (a: Record<string, any>) =>
  !a.starts_at ? '' : a.ends_at ? `, de ${time(a.starts_at)} a ${time(a.ends_at)}` : `, a las ${time(a.starts_at)}`;
// deno-lint-ignore no-explicit-any
export function activityWhen(a: Record<string, any>, year = false): string {
  const date = (d: string) => new Date(d + 'T00:00:00Z');
  if (a.open_ended) return `Desde el ${SHORT.format(date(a.starts_on))}${year ? ` de ${a.starts_on.slice(0, 4)}` : ''}${hours(a)}`;
  const next = (date(a.ends_on).getTime() - date(a.starts_on).getTime()) / 86400000;
  // De noche a la madrugada siguiente es un solo día.
  const one = next === 0 || (next === 1 && a.starts_at && a.ends_at && time(a.ends_at) <= time(a.starts_at));
  const day = one ? DAY.format(date(a.starts_on)) : `del ${SHORT.format(date(a.starts_on))} al ${SHORT.format(date(a.ends_on))}`;
  return day.charAt(0).toUpperCase() + day.slice(1) + (year ? ` de ${(one ? a.starts_on : a.ends_on).slice(0, 4)}` : '') + hours(a);
}

// agenda.html → agenda/<ruta>/, la página de cada actividad.
export const activityUrl = (agendaUrl: string, path: string) => `${agendaUrl.replace(/\.html$/, '')}/${path}/`;

function agenda(n: NewsletterInput, first: boolean): string {
  if (!n.activities?.length || !n.agendaUrl) return '';
  return `<h2 style="margin:${first ? '0' : '32px'} 0 16px;font-size:19px;line-height:1.3">Próximas actividades</h2>
${n.activities.map((a) => {
    const place = a.mode === 'online' ? 'Online' : [a.locality, a.area].filter(Boolean).join(', ');
    return `<p style="margin:0 0 16px"><a href="${escapeHtml(activityUrl(n.agendaUrl!, a.path))}" style="${LINK}">${escapeHtml(a.title)}</a><br>
${escapeHtml(activityWhen(a))}<br><span style="color:#5f665f;font-size:14px">${escapeHtml([place, a.item_name, !a.item_id && BY_TEAM].filter(Boolean).join(' · '))}</span></p>`;
  }).join('\n')}
<p style="margin:0 0 20px"><a href="${escapeHtml(n.agendaUrl)}" style="${LINK}">Ver toda la agenda</a></p>`;
}

// deno-lint-ignore no-explicit-any
function entityCard(e: Record<string, any>, n: NewsletterInput): string {
  const type = n.typeLabel[e.type];
  const place = [e.locality, e.area].filter(Boolean).join(', ');
  const summary = e.data?.mission || e.data?.description || '';
  const link = n.mapUrl ? `${n.mapUrl.replace(/\/+$/, '')}/?item=${encodeURIComponent(e.id)}` : '';
  const img = imageUrl(e.img, n.supabaseUrl);
  // Tabla y no «float»: Outlook de escritorio no lo respeta.
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr>
${img ? `<td width="112" valign="top" style="width:112px"><img src="${escapeHtml(img)}" alt="${escapeHtml(altText(e, type))}" width="96" style="display:block;width:96px;height:auto;border-radius:8px"></td>` : ''}
<td valign="top">
<h3 style="margin:0 0 4px;font-size:17px;line-height:1.3">${escapeHtml(e.name)}</h3>
<p style="margin:0 0 6px;color:#5f665f;font-size:14px">${escapeHtml([type, place].filter(Boolean).join(' · '))}</p>
${summary ? `<p style="margin:0 0 6px">${escapeHtml(summary)}</p>` : ''}
${link ? `<p style="margin:0"><a href="${escapeHtml(link)}" style="${LINK}">Ver su ficha en el mapa</a></p>` : ''}
</td></tr></table>`;
}

function footer(n: NewsletterInput): string {
  const every = n.intervalDays === 14 ? 'cada dos semanas' : n.intervalDays === 1 ? 'cada día' : `cada ${n.intervalDays} días`;
  const contact = n.contactEmail ? ` o escríbannos a <a href="mailto:${escapeHtml(n.contactEmail)}" style="color:#5f665f">${escapeHtml(n.contactEmail)}</a>` : '';
  // {{ unsubscribe }} lo sustituye Brevo por el enlace de baja de cada persona.
  return `
${n.signupUrl ? `<div style="margin:32px 0 0;padding:16px 20px;background:#eef4f5;border-radius:8px">
<p style="margin:0 0 6px"><strong>Inviten a alguien</strong></p>
<p style="margin:0">Si conocen a alguien a quien le puede gustar este correo, <a href="${escapeHtml(n.signupUrl)}" style="${LINK}">pásenle este enlace para apuntarse</a>.</p>
</div>` : ''}
<div style="margin:24px 0 0;padding:16px 0 0;border-top:1px solid #d9dfdd;color:#5f665f;font-size:13px;line-height:1.5">
<p style="margin:0 0 8px">Reciben este correo ${every} porque pidieron las novedades de ${escapeHtml(n.site)}. Si no quieren recibir más, pueden <a href="{{ unsubscribe }}" style="color:#5f665f">darse de baja</a>${contact}.</p>
<p style="margin:0"><a href="${escapeHtml(n.siteUrl)}" style="color:#5f665f">${escapeHtml(n.siteUrl.replace(/^https?:\/\/|\/+$/g, ''))}</a></p>
</div>`;
}

export function newsletterHtml(n: NewsletterInput): string {
  const letter = n.intro
    ? letterHtml(n.intro, { map_url: n.mapUrl ?? n.siteUrl, form_url: n.formUrl, signup_url: n.signupUrl })
    : '';
  const count = n.entities.length;
  const lead = n.intro
    ? `En este correo les presentamos ${count === 1 ? 'esta ficha' : `estas ${count} fichas`}:`
    : `Desde el último correo se ${count === 1 ? 'ha sumado esta ficha' : `han sumado estas ${count} fichas`}:`;
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px"><tr><td align="left" style="font-family:system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;color:#1d2b2f">
<p style="margin:0 0 24px;padding:0 0 16px;border-bottom:3px solid #0f5c6e;font-size:22px;font-weight:700"><a href="${escapeHtml(n.siteUrl)}" style="color:#0f5c6e;text-decoration:none">${escapeHtml(n.site)}</a></p>
${letter}
${count ? `<h2 style="margin:${letter ? '32px' : '0'} 0 8px;font-size:19px;line-height:1.3">${n.intro ? 'En el mapa' : 'Nuevas incorporaciones al mapa'}</h2>
<p style="margin:0 0 20px">${lead}</p>
${n.entities.map((e) => entityCard(e, n)).join('\n')}` : ''}
${agenda(n, !letter && !count)}
${footer(n)}
</td></tr></table>
</td></tr></table>
</body></html>`;
}

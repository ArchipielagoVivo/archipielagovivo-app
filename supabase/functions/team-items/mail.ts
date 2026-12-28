// Correos a las entidades añadidas de oficio. El principal rellena la plantilla
// del panel; el otro lleva solo el enlace, cuando lo piden desde el mapa.
import { escapeHtml, letterHtml } from '../announce/newsletter.ts';

type Field = { key: string; label: string; type?: string; public?: boolean };
export type TeamItem = {
  id: string; name: string; area?: string | null; locality?: string | null; img?: string | null;
  source_reference?: string | null; private_fields?: string[] | null; data?: Record<string, unknown> | null;
};

const oneLine = (v: unknown) => [].concat(v as never).join(', ').replace(/\s+/g, ' ').trim();

// Lo que se ve en el mapa, dato a dato. Los marcados como privados no se nombran.
export function publishedData(item: TeamItem, fields: Field[]): string {
  const hidden = new Set(item.private_fields ?? []);
  const rows: [string, string][] = [['Nombre', item.name]];
  const place = [item.locality, item.area].filter(Boolean).join(', ');
  if (place && !hidden.has('location')) rows.push(['Lugar', place]);
  if (item.img && !hidden.has('img')) rows.push(['Imagen', 'su logo']);
  for (const f of fields) {
    const v = oneLine(item.data?.[f.key] ?? '');
    if (v && f.public !== false && !hidden.has(f.key)) {
      rows.push([f.label, f.type === 'select' ? v.replace(/^\d+ - /, '') : v]);
    }
  }
  return rows.map(([k, v]) => `- **${k}:** ${v}`).join('\n');
}

export type MailInput = {
  site: string; siteUrl: string; mapUrl: string; privacyUrl: string; link: string;
  subject: string; body: string; item: TeamItem; fields: Field[];
};

export function buildMail(m: MailInput): { subject: string; html: string; text: string } {
  const values: Record<string, string> = {
    name: oneLine(m.item.name),
    data: publishedData(m.item, m.fields),
    source: oneLine(m.item.source_reference ?? ''),
    link: m.link,
    map_url: m.mapUrl ? `${m.mapUrl.replace(/\/+$/, '')}/?item=${encodeURIComponent(m.item.id)}` : m.siteUrl,
    privacy_url: m.privacyUrl
  };
  // Sin el enlace no podrían corregirla ni borrarla: va siempre.
  const body = m.body.includes('{link}') ? m.body : `${m.body}\n\n[Ver, corregir o borrar la ficha]({link})`;
  const fill = (s: string) => s.replace(/\{([a-z_]+)\}/g, (all, k) => values[k] ?? all);
  return {
    subject: fill(m.subject).replace(/\s+/g, ' ').trim(),
    text: fill(body)
      .replace(/^##\s+/gm, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/\[([^\]]+)\]\(([^\s)]+)\)/g, '$1: $2'),
    html: `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px 16px;background:#ffffff">
<div style="max-width:600px;margin:0 auto;font-family:system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;color:#1d2b2f">
<p style="margin:0 0 24px;padding:0 0 16px;border-bottom:3px solid #0f5c6e;font-size:22px;font-weight:700"><a href="${escapeHtml(m.siteUrl)}" style="color:#0f5c6e;text-decoration:none">${escapeHtml(m.site)}</a></p>
${letterHtml(body, values)}
</div></body></html>`
  };
}

export function buildLinkMail(m: { site: string; name: string; link: string }): { subject: string; html: string; text: string } {
  const name = oneLine(m.name);
  const why = `Alguien ha pedido, desde el mapa de ${m.site}, el enlace para gestionar la ficha de ${name}.`;
  const what = 'Con este enlace pueden aceptarla, completarla o eliminarla:';
  const not = 'Si no han sido ustedes, no hace falta que hagan nada. No compartan el enlace: quien lo tenga puede cambiar la ficha.';
  return {
    subject: `Su enlace para la ficha de ${name}`,
    text: ['Hola:', why, what, m.link, not, m.site].join('\n\n'),
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;line-height:1.55;color:#1d2b2f">
<p>Hola:</p><p>${escapeHtml(why)}</p><p>${escapeHtml(what)}</p>
<p><a href="${escapeHtml(m.link)}" style="display:inline-block;background:#0f5c6e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Ver nuestra ficha</a></p>
<p>${escapeHtml(not)}</p><p>${escapeHtml(m.site)}</p></div>`
  };
}

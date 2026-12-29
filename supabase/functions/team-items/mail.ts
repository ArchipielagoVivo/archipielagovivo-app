// Correos a las entidades añadidas de oficio. El principal rellena la plantilla
// del panel; los demás son avisos cortos sobre lo que piden desde el mapa.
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
  notes?: string | null; // lo que el equipo pide corregir
};

export function buildMail(m: MailInput): { subject: string; html: string; text: string } {
  const values: Record<string, string> = {
    name: oneLine(m.item.name),
    data: publishedData(m.item, m.fields),
    source: oneLine(m.item.source_reference ?? ''),
    link: m.link,
    map_url: m.mapUrl ? `${m.mapUrl.replace(/\/+$/, '')}/?item=${encodeURIComponent(m.item.id)}` : m.siteUrl,
    privacy_url: m.privacyUrl,
    notes: m.notes?.trim() ?? ''
  };
  // Sin el enlace no podrían corregirla ni borrarla: va siempre.
  let body = m.body.includes('{link}') ? m.body : `${m.body}\n\n[Ver, corregir o borrar la ficha]({link})`;
  if (values.notes && !body.includes('{notes}')) {
    // Antes del apartado que lleva el enlace o, si no hay apartados, de su párrafo.
    const upTo = body.slice(0, body.indexOf('{link}'));
    const heading = upTo.lastIndexOf('\n## ');
    const at = heading >= 0 ? heading + 1 : upTo.lastIndexOf('\n\n') + 2;
    const cut = heading < 0 && !upTo.includes('\n\n') ? 0 : at;
    body = `${body.slice(0, cut)}## Qué les pedimos que corrijan\n{notes}\n\n${body.slice(cut)}`;
  }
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

type Mail = { subject: string; html: string; text: string };

function shortMail(site: string, subject: string, paragraphs: string[], button?: { label: string; link: string }, end: string[] = []): Mail {
  const p = (t: string) => `<p>${escapeHtml(t).replace(/\n/g, '<br>')}</p>`;
  return {
    subject,
    text: ['Hola:', ...paragraphs, ...(button ? [button.link] : []), ...end, site].join('\n\n'),
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;line-height:1.55;color:#1d2b2f">
${['Hola:', ...paragraphs].map(p).join('')}
${button ? `<p><a href="${escapeHtml(button.link)}" style="display:inline-block;background:#0f5c6e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${escapeHtml(button.label)}</a></p>` : ''}
${[...end, site].map(p).join('')}</div>`
  };
}
const NOT_YOU = 'Si no han sido ustedes, no hace falta que hagan nada.';
const KEEP = 'No compartan el enlace: quien lo tenga puede cambiar la ficha.';

export function buildLinkMail(m: { site: string; name: string; link: string }): Mail {
  const name = oneLine(m.name);
  return shortMail(m.site, `Su enlace para la ficha de ${name}`, [
    `Alguien ha pedido, desde el mapa de ${m.site}, el enlace para gestionar la ficha de ${name}.`,
    'Con este enlace pueden aceptarla, completarla o eliminarla:'
  ], { label: 'Ver nuestra ficha', link: m.link }, [`${NOT_YOU} ${KEEP}`]);
}

// Observaciones del equipo. first: la entidad aún no sabe nada y la ficha está
// oculta, así que el correo tipo, que habla del mapa, no sirve.
export function buildNotesMail(m: { site: string; name: string; link: string; notes: string; first: boolean; hidden: boolean; source?: string | null; privacyUrl: string }): Mail {
  const name = oneLine(m.name);
  const why = m.first
    ? [`Les escribimos de ${m.site}, un mapa colaborativo de las personas, los colectivos y los proyectos que cuidan, transforman y sostienen Canarias.`,
      `Hemos preparado una ficha de ${name} de oficio, es decir, sin que ustedes se hayan inscrito, con información que ya era pública${m.source ? ` (${oneLine(m.source)})` : ''}. Consideramos que lo que hacen es tan importante y representativo que este mapa no podría funcionar sin ustedes. Ahora mismo no está publicada.`]
    : [`Hemos revisado la ficha de ${name}, que añadimos de oficio a ${m.site}, y les pedimos que corrijan o completen algunas cosas. ${m.hidden ? 'Ahora no se ve en el mapa.' : 'Sigue en el mapa.'}`];
  return shortMail(m.site, m.first ? `Hemos preparado la ficha de ${name} para el mapa` : `La ficha de ${name} está pendiente de corregir`, [
    ...why, 'Qué les pedimos que corrijan:', m.notes.trim(),
    'Con este enlace pueden completarla y aceptarla o, si prefieren no estar, eliminarla. No hace falta crear una cuenta:'
  ], { label: 'Ver nuestra ficha', link: m.link }, [KEEP,
    `Su dirección de correo no se muestra en el mapa. Cómo cuidamos los datos: ${m.privacyUrl}`,
    'Para cualquier duda, respondan a este correo.']);
}

// Quien reclama una ficha o pide quitarla confirma primero su correo.
export function buildClaimMail(m: { site: string; name: string; link: string; kind: string }): Mail {
  const name = oneLine(m.name);
  const remove = m.kind === 'delete';
  return shortMail(m.site, remove ? `Confirmen que quieren quitar la ficha de ${name}` : `Confirmen su correo para la ficha de ${name}`, [
    `Con este correo han pedido ${remove ? 'quitar' : 'hacerse cargo de'} la ficha de ${name} en el mapa de ${m.site}.`,
    'Para seguir, abran este enlace y confírmenlo. Vale durante 7 días:'
  ], { label: 'Confirmar', link: m.link }, [NOT_YOU]);
}

// Lo que ha decidido el equipo.
export function buildAnswerMail(m: { site: string; name: string; kind: string; approved: boolean; link?: string; note?: string }): Mail {
  const name = oneLine(m.name);
  const note = m.note?.trim() ? [`Nota del equipo: ${m.note.trim()}`] : [];
  if (m.kind === 'delete') {
    return m.approved
      ? shortMail(m.site, `La ficha de ${name} está eliminada`, [`Hemos borrado la ficha de ${name} y su imagen, y no volveremos a añadirla.`, ...note])
      : shortMail(m.site, `Sobre la ficha de ${name}`, [`Hemos revisado su petición de quitar la ficha de ${name} y no la hemos eliminado.`, ...note, 'Si creen que es un error, respondan a este correo.']);
  }
  return m.approved
    ? shortMail(m.site, `La ficha de ${name} ya es suya`, [`Hemos comprobado que ${name} es su entidad. Ya pueden quitar el código.`, ...note,
      'Con este enlace pueden aceptar la ficha, completarla o eliminarla:'], { label: 'Ver nuestra ficha', link: m.link ?? '' }, [KEEP])
    : shortMail(m.site, `Sobre la ficha de ${name}`, [`No hemos podido comprobar que la ficha de ${name} sea suya.`, ...note, 'Si creen que es un error, respondan a este correo.']);
}

export function buildTeamMail(m: { site: string; name: string; kind: string; hid: boolean; email: string; place?: string | null; link: string }): Mail {
  const name = oneLine(m.name);
  return shortMail(m.site, `[${m.site}] ${m.kind === 'delete' ? 'Piden quitar' : 'Reclaman'} la ficha de ${name}`, [
    m.kind === 'delete'
      ? `${m.email} ha pedido quitar la ficha de ${name}. ${m.hid ? 'Ya está oculta: decidan si se borra o vuelve al mapa.' : 'Sigue en el mapa hasta que lo decidan.'}`
      : `${m.email} dice que ${name} es su entidad y que ha puesto el código aquí: ${oneLine(m.place)}`,
    'Está en el panel, en «Fichas de oficio».'
  ], m.link ? { label: 'Abrir el panel', link: m.link } : undefined);
}

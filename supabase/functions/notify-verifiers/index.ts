/**
 * notify-verifiers · Edge Function
 *
 * Se llama desde el trigger de la migración *_notify_verifiers.sql cada vez
 * que entra una inscripción nueva (verification_status = 'pending').
 *
 *  1. Avisa por correo al equipo verificador (staff con rol admin o verifier,
 *     o la lista VERIFIER_EMAILS si se define).
 *  2. Opcionalmente confirma la recepción a quien se ha inscrito.
 *
 * También la llama el trigger de item_changes (migración 0015): avisa al
 * equipo de los cambios propuestos desde mi-ficha/ y, si SEND_CONFIRMATION
 * es "true", a quien lleva la ficha cuando se revisan.
 *
 * Y el de activities (migración de la agenda): avisa al equipo de las
 * actividades nuevas o cambiadas y a la entidad de lo que se decide.
 *
 * Secretos (supabase secrets set …):
 *   NOTIFY_SECRET        obligatorio · el mismo valor guardado en Vault
 *                        como 'notify_verifiers_secret'
 *   BREVO_API_KEY        o RESEND_API_KEY · proveedor de correo
 *   MAIL_FROM            p. ej. "Archipiélago Vivo <hola@ejemplo.org>"
 *                        (dominio o remitente validado en el proveedor)
 *   ADMIN_URL            URL del panel, p. ej. https://ejemplo.org/admin/
 *   OWNER_URL            página donde cada quien cambia su ficha (mi-ficha/)
 *   SITE_NAME            nombre que aparece en los correos (por defecto "Archipiélago Vivo")
 *   VERIFIER_EMAILS      opcional · lista separada por comas; si no existe se
 *                        usan los correos de public.staff
 *   SEND_CONFIRMATION    opcional · "true" para escribir a contributor_email
 *
 * SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

type Entity = {
  id: string;
  type?: string | null;
  type_label?: string | null;
  name?: string | null;
  summary?: string | null;
  area?: string | null;
  locality?: string | null;
  location_text?: string | null;
  contributor_email?: string | null;
  contributor_name?: string | null;
  verification_status?: string | null;
};

type ItemChange = {
  id: string;
  name?: string | null;
  contributor_email?: string | null;
  contributor_name?: string | null;
  change_status?: 'pending' | 'approved' | 'rejected';
  review_note?: string | null;
  fields?: string[] | null;
};

const env = (key: string, fallback = '') => Deno.env.get(key) ?? fallback;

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

const SITE_NAME = env('SITE_NAME', 'Archipiélago Vivo');

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]!));
}

function parseFrom(from: string): { name: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || SITE_NAME, email: m[2] } : { name: SITE_NAME, email: from.trim() };
}

async function sendMail(to: string[], subject: string, html: string, text: string): Promise<void> {
  if (!to.length) return;
  const from = parseFrom(env('MAIL_FROM'));
  if (!from.email) throw new Error('Falta MAIL_FROM');

  const brevo = env('BREVO_API_KEY');
  const resend = env('RESEND_API_KEY');

  let res: Response;
  if (brevo) {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevo, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: from,
        to: to.map((email) => ({ email })),
        subject,
        htmlContent: html,
        textContent: text
      })
    });
  } else if (resend) {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${resend}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: `${from.name} <${from.email}>`, to, subject, html, text })
    });
  } else {
    throw new Error('Falta BREVO_API_KEY o RESEND_API_KEY');
  }

  if (!res.ok) {
    throw new Error(`El proveedor de correo respondió ${res.status}: ${await res.text()}`);
  }
}

async function verifierEmails(): Promise<string[]> {
  const fixed = env('VERIFIER_EMAILS')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (fixed.length) return fixed;

  const admin = createClient(env('SUPABASE_URL'), serviceKey(), {
    auth: { persistSession: false }
  });

  const { data: staff, error } = await admin
    .from('staff')
    .select('user_id, role')
    .in('role', ['admin', 'verifier']);
  if (error) throw error;

  const emails: string[] = [];
  for (const row of staff ?? []) {
    const { data } = await admin.auth.admin.getUserById(row.user_id);
    if (data?.user?.email) emails.push(data.user.email);
  }
  return [...new Set(emails)];
}

function place(e: Entity): string {
  return [e.locality, e.area].filter(Boolean).join(', ') || e.location_text || '';
}

function adminLink(id: string): string {
  const adminUrl = env('ADMIN_URL');
  return adminUrl ? `${adminUrl.replace(/\/+$/, '')}/#/item/${encodeURIComponent(id)}` : '';
}

async function notifyVerifiers(e: Entity): Promise<void> {
  const to = await verifierEmails();
  if (!to.length) return;

  const link = adminLink(e.id);
  const name = e.name || '(sin nombre)';
  const subject = `[${SITE_NAME}] Nueva inscripción pendiente: ${name}`;

  const text = [
    `Nueva inscripción: ${name}`,
    e.type_label ? `Tipo: ${e.type_label}` : '',
    place(e) ? `Lugar: ${place(e)}` : '',
    e.summary ? `\n${e.summary}\n` : '',
    'Ya aparece en el mapa con el icono de "pendiente de verificación".',
    link ? `Revisarla: ${link}` : 'Revísala en el panel de administración.',
    `ID: ${e.id}`
  ].filter(Boolean).join('\n');

  const html = `
    <p><strong>Nueva inscripción:</strong> ${escapeHtml(name)}</p>
    <ul>
      ${e.type_label ? `<li>Tipo: ${escapeHtml(e.type_label)}</li>` : ''}
      ${place(e) ? `<li>Lugar: ${escapeHtml(place(e))}</li>` : ''}
      <li>ID: <code>${escapeHtml(e.id)}</code></li>
    </ul>
    ${e.summary ? `<blockquote>${escapeHtml(e.summary)}</blockquote>` : ''}
    <p>Ya aparece en el mapa con el icono de <em>pendiente de verificación</em>.</p>
    ${link ? `<p><a href="${escapeHtml(link)}">Revisar y verificar</a></p>` : ''}`;

  await sendMail(to, subject, html, text);
}

// Enlaces a la comunidad si la persona lo pidió en el formulario: Telegram
// (canal de avisos y grupo de bienvenida de la comunidad) o, para permisos antiguos, WhatsApp.
type Invite = { label: string; links: Array<{ text: string; url: string }> };
async function communityInvite(entityId: string): Promise<Invite | null> {
  try {
    const admin = createClient(env('SUPABASE_URL'), serviceKey(), {
      auth: { persistSession: false }
    });
    const [{ data: consents }, { data: settings }] = await Promise.all([
      admin.from('consents').select('purpose, status, granted_at').eq('item_id', entityId)
        .in('purpose', ['telegram', 'whatsapp']).order('granted_at', { ascending: false }),
      admin.from('settings').select('*').maybeSingle()
    ]);
    const granted = (purpose: string) =>
      (consents ?? []).find((c: any) => c.purpose === purpose)?.status === 'granted';
    if (granted('telegram')) {
      const links = [
        settings?.telegram_group_url && { text: 'el grupo de bienvenida, desde el que se llega a los demás chats', url: String(settings.telegram_group_url) },
        settings?.telegram_channel_url && { text: 'el canal, para los avisos', url: String(settings.telegram_channel_url) }
      ].filter(Boolean) as Invite['links'];
      return links.length ? { label: 'Telegram', links } : null;
    }
    if (granted('whatsapp') && settings?.whatsapp_invite_url) {
      return { label: 'WhatsApp', links: [{ text: 'la comunidad', url: String(settings.whatsapp_invite_url) }] };
    }
    return null;
  } catch {
    return null;
  }
}

async function confirmToContributor(e: Entity): Promise<void> {
  if (env('SEND_CONFIRMATION') !== 'true' || !e.contributor_email) return;
  const invite = await communityInvite(e.id);

  const owner = env('OWNER_URL');
  const name = e.name || 'tu ficha';
  const subject = `${SITE_NAME}: hemos recibido tu inscripción`;
  const hello = e.contributor_name ? `Hola, ${e.contributor_name}:` : 'Hola:';
  const text = [
    hello,
    '',
    `Hemos recibido la inscripción de "${name}" (código ${e.id}).`,
    'Ya aparece en el mapa con una marca de "pendiente de verificación", que quitaremos cuando el equipo la revise.',
    owner
      ? `Si quieres cambiar algo o retirarla, entra con este mismo correo en ${owner}`
      : 'Si quieres cambiar algo o retirarla, responde a este correo indicando el código.',
    invite
      ? `\nComo pediste, ${invite.links.length > 1 ? 'estos son los enlaces' : 'este es el enlace'} para unirte a la comunidad de ${invite.label}:\n` +
        invite.links.map((l) => `- ${l.text}: ${l.url}`).join('\n')
      : '',
    '',
    SITE_NAME
  ].join('\n');
  const html = `
    <p>${escapeHtml(hello)}</p>
    <p>Hemos recibido la inscripción de <strong>${escapeHtml(name)}</strong> (código <code>${escapeHtml(e.id)}</code>).</p>
    <p>Ya aparece en el mapa con una marca de <em>pendiente de verificación</em>, que quitaremos cuando el equipo la revise.</p>
    ${owner
      ? `<p>Si quieres cambiar algo o retirarla, entra con este mismo correo en <a href="${escapeHtml(owner)}">Mi ficha</a>.</p>`
      : '<p>Si quieres cambiar algo o retirarla, responde a este correo indicando el código.</p>'}
    ${invite ? `<p>Como pediste, aquí tienes ${invite.links.length > 1 ? 'los enlaces' : 'el enlace'} para unirte a la comunidad de ${escapeHtml(invite.label)}:</p>
    <ul>${invite.links.map((l) => `<li><a href="${escapeHtml(l.url)}">${escapeHtml(l.text)}</a></li>`).join('')}</ul>` : ''}
    <p>${escapeHtml(SITE_NAME)}</p>`;

  await sendMail([e.contributor_email], subject, html, text);
}

// Cambios propuestos desde mi-ficha/: aviso al equipo.
async function notifyProposal(c: ItemChange): Promise<void> {
  const to = await verifierEmails();
  if (!to.length) return;
  const link = adminLink(c.id);
  const name = c.name || '(sin nombre)';
  const fields = (c.fields ?? []).join(', ');

  const text = [
    `Han propuesto cambios en la ficha de ${name}.`,
    fields ? `Qué cambia: ${fields}` : '',
    'En el mapa se sigue viendo la versión anterior hasta que los aprueben.',
    link ? `Ver las diferencias: ${link}` : 'Revísenlos en el panel de administración.'
  ].filter(Boolean).join('\n');
  const html = `
    <p>Han propuesto cambios en la ficha de <strong>${escapeHtml(name)}</strong>.</p>
    ${fields ? `<p>Qué cambia: ${escapeHtml(fields)}</p>` : ''}
    <p>En el mapa se sigue viendo la versión anterior hasta que los aprueben.</p>
    ${link ? `<p><a href="${escapeHtml(link)}">Ver las diferencias</a></p>` : ''}`;
  await sendMail(to, `[${SITE_NAME}] Cambios por revisar: ${name}`, html, text);
}

// Cambios revisados: aviso a quien lleva la ficha.
async function notifyReview(c: ItemChange): Promise<void> {
  if (env('SEND_CONFIRMATION') !== 'true' || !c.contributor_email) return;
  const approved = c.change_status === 'approved';
  const name = c.name || 'tu ficha';
  const owner = env('OWNER_URL');
  const hello = c.contributor_name ? `Hola, ${c.contributor_name}:` : 'Hola:';
  const result = approved
    ? `Hemos aprobado los cambios de la ficha "${name}".`
    : `No hemos publicado los cambios de la ficha "${name}". Se mantiene la versión anterior.`;

  const text = [
    hello, '', result,
    c.review_note ? `Nota del equipo: ${c.review_note}` : '',
    owner ? `Puedes verla y cambiarla en ${owner}` : '',
    '', SITE_NAME
  ].join('\n');
  const html = `
    <p>${escapeHtml(hello)}</p>
    <p>${escapeHtml(result)}</p>
    ${c.review_note ? `<p>Nota del equipo:</p><blockquote>${escapeHtml(c.review_note)}</blockquote>` : ''}
    ${owner ? `<p>Puedes verla y cambiarla en <a href="${escapeHtml(owner)}">Mi ficha</a>.</p>` : ''}
    <p>${escapeHtml(SITE_NAME)}</p>`;
  await sendMail([c.contributor_email], `${SITE_NAME}: ${approved ? 'cambios aprobados' : 'cambios no publicados'}`, html, text);
}

type Activity = {
  id: string;
  name?: string | null;
  contributor_email?: string | null;
  contributor_name?: string | null;
  title?: string | null;
  status?: string;
  event?: 'new' | 'changed' | 'reviewed';
  was_change?: boolean;     // cambios sobre una que ya estaba en la agenda
  approved?: boolean;
  review_note?: string | null;
};

async function notifyActivity(a: Activity): Promise<void> {
  const name = a.name || '(sin nombre)';
  const title = a.title || '(sin título)';
  if (a.event !== 'reviewed') {
    const to = await verifierEmails();
    if (!to.length) return;
    const adminUrl = env('ADMIN_URL');
    const link = adminUrl ? `${adminUrl.replace(/\/+$/, '')}/#/agenda` : '';
    const what = a.event === 'new' ? `${name} quiere anunciar una actividad: ${title}.` : `${name} ha cambiado una actividad: ${title}.`;
    const wait = a.was_change
      ? 'En la agenda se sigue viendo la versión anterior hasta que la aprueben.'
      : 'No sale en la agenda hasta que la aprueben.';
    await sendMail(to, `[${SITE_NAME}] Actividad por revisar: ${title}`, `
    <p>${escapeHtml(what)}</p>
    <p>${wait}</p>
    ${link ? `<p><a href="${escapeHtml(link)}">Revisarla</a></p>` : ''}`,
    [what, wait, link ? `Revisarla: ${link}` : 'Revísenla en el panel de administración.'].join('\n'));
    return;
  }

  if (env('SEND_CONFIRMATION') !== 'true' || !a.contributor_email) return;
  const owner = env('OWNER_URL');
  const hello = a.contributor_name ? `Hola, ${a.contributor_name}:` : 'Hola:';
  const result = a.approved
    ? `«${title}» ya está en la agenda.`
    : a.status === 'rejected' && a.was_change
      ? `Hemos retirado «${title}» de la agenda.`
      : a.was_change
      ? `No hemos publicado los últimos cambios de «${title}». En la agenda sigue la versión anterior.`
      : `No hemos publicado «${title}» en la agenda.`;
  const site = env('SITE_URL').replace(/\/+$/, '');
  const agenda = a.approved && site ? `${site}/agenda.html` : '';
  const text = [
    hello, '', result,
    agenda ? `Verla: ${agenda}` : '',
    a.review_note ? `Nota del equipo: ${a.review_note}` : '',
    owner ? `Puedes cambiarla en ${owner}` : '',
    '', SITE_NAME
  ].join('\n');
  const html = `
    <p>${escapeHtml(hello)}</p>
    <p>${escapeHtml(result)}${agenda ? ` <a href="${escapeHtml(agenda)}">Ver la agenda</a>.` : ''}</p>
    ${a.review_note ? `<p>Nota del equipo:</p><blockquote>${escapeHtml(a.review_note)}</blockquote>` : ''}
    ${owner ? `<p>Puedes cambiarla en <a href="${escapeHtml(owner)}">Mi ficha</a>.</p>` : ''}
    <p>${escapeHtml(SITE_NAME)}</p>`;
  await sendMail([a.contributor_email], `${SITE_NAME}: ${a.approved ? 'actividad en la agenda' : a.was_change && a.status !== 'rejected' ? 'cambios no publicados' : 'actividad no publicada'}`, html, text);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const secret = env('NOTIFY_SECRET');
  if (!secret || req.headers.get('x-notify-secret') !== secret) {
    return new Response('Unauthorized', { status: 401 });
  }

  let body: { type?: string; table?: string; record?: Entity & ItemChange & Activity };
  try {
    body = await req.json();
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  const e = body.record;
  if (e?.id && body.table === 'activities') {
    try {
      await notifyActivity(e);
      return Response.json({ ok: true });
    } catch (err) {
      console.error('notify-verifiers actividad', e.id, err);
      return Response.json({ ok: false }, { status: 502 });
    }
  }
  if (e?.id && body.table === 'item_changes') {
    try {
      await (e.change_status === 'pending' ? notifyProposal(e) : notifyReview(e));
      return Response.json({ ok: true });
    } catch (err) {
      console.error('notify-verifiers', e.id, err);
      return Response.json({ ok: false }, { status: 502 });
    }
  }
  if (!e?.id || body.type !== 'INSERT' || e.verification_status !== 'pending') {
    return Response.json({ skipped: true });
  }

  const results = await Promise.allSettled([notifyVerifiers(e), confirmToContributor(e)]);
  const errors = results
    .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    .map((r) => String(r.reason?.message ?? r.reason));

  if (errors.length) console.error('notify-verifiers', e.id, errors);
  return Response.json({ ok: errors.length === 0, errors }, { status: errors.length ? 502 : 200 });
});

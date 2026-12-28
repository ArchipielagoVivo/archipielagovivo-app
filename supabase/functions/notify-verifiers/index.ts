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

// Enlace a la comunidad de WhatsApp si la persona lo pidió en el formulario.
async function whatsappInvite(entityId: string): Promise<string | null> {
  try {
    const admin = createClient(env('SUPABASE_URL'), serviceKey(), {
      auth: { persistSession: false }
    });
    const [{ data: consent }, { data: settings }] = await Promise.all([
      admin.from('consents').select('status').eq('item_id', entityId).eq('purpose', 'whatsapp')
        .order('granted_at', { ascending: false }).limit(1).maybeSingle(),
      admin.from('settings').select('whatsapp_invite_url').maybeSingle()
    ]);
    return consent?.status === 'granted' && settings?.whatsapp_invite_url
      ? String(settings.whatsapp_invite_url)
      : null;
  } catch {
    return null;
  }
}

async function confirmToContributor(e: Entity): Promise<void> {
  if (env('SEND_CONFIRMATION') !== 'true' || !e.contributor_email) return;
  const invite = await whatsappInvite(e.id);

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
    invite ? `\nComo pediste, este es el enlace para unirte a la comunidad de WhatsApp: ${invite}` : '',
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
    ${invite ? `<p>Como pediste, aquí tienes el enlace para <a href="${escapeHtml(invite)}">unirte a la comunidad de WhatsApp</a>.</p>` : ''}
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

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const secret = env('NOTIFY_SECRET');
  if (!secret || req.headers.get('x-notify-secret') !== secret) {
    return new Response('Unauthorized', { status: 401 });
  }

  let body: { type?: string; table?: string; record?: Entity & ItemChange };
  try {
    body = await req.json();
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  const e = body.record;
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

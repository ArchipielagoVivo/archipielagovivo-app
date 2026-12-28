/**
 * newsletter · Edge Function
 *
 * Alta al boletín por correo desde la página boletin/, sin tener ficha.
 *
 *  POST {action:"subscribe", email}  manda un correo con el enlace para
 *                                    confirmar. No dice si ya estaba apuntada.
 *  POST {action:"confirm", t}        confirma y añade la dirección a la lista
 *                                    de Brevo (settings.newsletter_list_ids).
 *
 * La baja la gestiona Brevo con el enlace que lleva cada boletín.
 *
 * Es pública. Para que nadie la use para molestar: un correo por dirección
 * cada 10 minutos y MAX_PER_HOUR en total. Lo que no se confirma en 7 días
 * se borra.
 *
 * Secretos: BREVO_API_KEY, MAIL_FROM, SIGNUP_URL (página boletin/), SITE_NAME.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';
import { brevo, syncSignups } from '../_shared/brevo.ts';

const env = (k: string, d = '') => Deno.env.get(k) ?? d;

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

const MAX_PER_HOUR = 30;
const RETRY_MINUTES = 10;
const EXPIRES_DAYS = 7;
// El mismo texto que enseña la página: queda guardado como constancia.
const CONSENT = 'Quiero recibir por correo las novedades de Archipiélago Vivo.';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, apikey, authorization, x-client-info'
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export function cleanEmail(raw: unknown): string | null {
  const v = String(raw ?? '').trim().toLowerCase();
  return v.length <= 254 && /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[a-z0-9-]{2,}$/.test(v) ? v : null;
}

async function sendConfirmation(email: string, token: string): Promise<void> {
  const site = env('SITE_NAME', 'Archipiélago Vivo');
  const from = env('MAIL_FROM');
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const sender = m ? { name: m[1].trim() || site, email: m[2] } : { name: site, email: from.trim() };
  // En el fragmento (#), que no llega a los registros de ningún servidor.
  const link = `${env('SIGNUP_URL')}#t=${token}`;
  const res = await brevo(env('BREVO_API_KEY'), 'POST', '/smtp/email', {
    sender,
    to: [{ email }],
    subject: `Confirma que quieres recibir el correo de ${site}`,
    htmlContent: `<div style="font-family:system-ui,sans-serif;max-width:560px;line-height:1.55;color:#1d2b2f">
<p>Hola:</p>
<p>Alguien ha apuntado esta dirección para recibir las novedades de ${site}. Si has sido tú, confírmalo aquí:</p>
<p><a href="${link}" style="display:inline-block;background:#0f5c6e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Confirmar</a></p>
<p>Si no has sido tú, no hagas nada: no te escribiremos más. El enlace vale ${EXPIRES_DAYS} días.</p>
<p>${site}</p></div>`,
    textContent: `Hola:\n\nAlguien ha apuntado esta dirección para recibir las novedades de ${site}. Si has sido tú, confírmalo aquí:\n${link}\n\nSi no has sido tú, no hagas nada: no te escribiremos más. El enlace vale ${EXPIRES_DAYS} días.\n\n${site}`
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
}

// deno-lint-ignore no-explicit-any
async function subscribe(db: any, body: Record<string, unknown>): Promise<Response> {
  const email = cleanEmail(body.email);
  if (!email) return json({ error: 'Revisa la dirección de correo.' }, 400);
  if (body.website_confirm) return json({ ok: true }); // trampa para robots

  await db.from('newsletter_signups').delete().is('confirmed_at', null).lt('requested_at', ago(EXPIRES_DAYS * 1440));

  const { data: prev, error } = await db.from('newsletter_signups').select('requested_at').eq('email', email).maybeSingle();
  if (error) throw error;
  if (prev && prev.requested_at > ago(RETRY_MINUTES)) return json({ ok: true });

  const { count, error: ce } = await db.from('newsletter_signups')
    .select('email', { count: 'exact', head: true }).gt('requested_at', ago(60));
  if (ce) throw ce;
  if ((count ?? 0) >= MAX_PER_HOUR) return json({ error: 'Ahora mismo hay muchas altas. Prueba dentro de una hora.' }, 429);

  const token = crypto.randomUUID();
  const { error: ue } = await db.from('newsletter_signups')
    .upsert({ email, token, consent_text: CONSENT, requested_at: new Date().toISOString() });
  if (ue) throw ue;
  await sendConfirmation(email, token);
  return json({ ok: true });
}

// deno-lint-ignore no-explicit-any
async function confirm(db: any, body: Record<string, unknown>): Promise<Response> {
  const t = String(body.t ?? '');
  const expired = () => json({ error: 'Este enlace ya no vale. Vuelve a apuntarte y te mandamos otro.' }, 404);
  if (!/^[0-9a-f-]{36}$/i.test(t)) return expired();
  const { data: row, error } = await db.from('newsletter_signups')
    .update({ confirmed_at: new Date().toISOString(), synced_at: null })
    .eq('token', t).gt('requested_at', ago(EXPIRES_DAYS * 1440)).select('email').maybeSingle();
  if (error) throw error;
  if (!row) return expired();
  // El permiso ya está guardado: si Brevo falla, se reintenta con el próximo boletín.
  try {
    const { data: s } = await db.from('settings').select('newsletter_list_ids').single();
    await syncSignups(db, env('BREVO_API_KEY'), s?.newsletter_list_ids ?? []);
  } catch (err) {
    console.error('newsletter sync', err);
  }
  return json({ ok: true });
}

if (import.meta.main) {
  const db = createClient(env('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false } });
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: 'json' }, 400); }
    try {
      if (body?.action === 'subscribe') return await subscribe(db, body);
      if (body?.action === 'confirm') return await confirm(db, body);
      return json({ error: 'action' }, 400);
    } catch (err) {
      console.error('newsletter', err);
      return json({ error: 'No ha funcionado. Prueba otra vez dentro de un rato.' }, 500);
    }
  });
}

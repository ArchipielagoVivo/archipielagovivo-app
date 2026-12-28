/**
 * newsletter · Edge Function
 *
 * Suscripción desde la página boletin/, sin tener ficha: boletín, comunidad
 * de Telegram o ambos. Son permisos distintos.
 *
 *  POST {action:"subscribe", email, purposes}  manda un correo con el enlace
 *                                    para confirmar. No dice si ya estaba.
 *  POST {action:"check", t}          qué se pidió con ese enlace.
 *  POST {action:"confirm", t}        confirma. El boletín pasa a la lista de
 *                                    Brevo (settings.newsletter_list_ids); la
 *                                    comunidad devuelve los enlaces de
 *                                    Telegram, que no están en la web.
 *  POST {action:"remove", email}     borra la suscripción y saca la dirección
 *                                    de la lista. Solo administración.
 *
 * La baja del boletín la gestiona Brevo con el enlace que lleva cada uno.
 *
 * Es pública. Para que nadie la use para molestar: un correo por dirección
 * cada 10 minutos y MAX_PER_HOUR en total. Lo que no se confirma en 7 días
 * se borra.
 *
 * Secretos: BREVO_API_KEY, MAIL_FROM, SIGNUP_URL (página boletin/), SITE_NAME.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';
import { brevo, removeFromLists, syncSignups } from '../_shared/brevo.ts';
import { cleanEmail, cleanPurposes, communityLinks, confirmationMail, CONSENT, type Purpose } from './signup.ts';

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

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, apikey, authorization, x-client-info'
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

async function sendConfirmation(email: string, token: string, purposes: Purpose[]): Promise<void> {
  const site = env('SITE_NAME', 'Archipiélago Vivo');
  const from = env('MAIL_FROM');
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const sender = m ? { name: m[1].trim() || site, email: m[2] } : { name: site, email: from.trim() };
  // En el fragmento (#), que no llega a los registros de ningún servidor.
  const link = `${env('SIGNUP_URL')}#t=${token}`;
  const mail = confirmationMail(site, link, purposes, EXPIRES_DAYS);
  const res = await brevo(env('BREVO_API_KEY'), 'POST', '/smtp/email', {
    sender, to: [{ email }], subject: mail.subject, htmlContent: mail.html, textContent: mail.text
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
}

// deno-lint-ignore no-explicit-any
async function subscribe(db: any, body: Record<string, unknown>): Promise<Response> {
  const email = cleanEmail(body.email);
  if (!email) return json({ error: 'Revisa la dirección de correo.' }, 400);
  const requested = cleanPurposes(body.purposes);
  if (!requested.length) return json({ error: 'Marca al menos una opción.' }, 400);
  if (body.website_confirm) return json({ ok: true }); // trampa para robots

  await db.from('newsletter_signups').delete()
    .is('confirmed_at', null).is('community_at', null).lt('requested_at', ago(EXPIRES_DAYS * 1440));

  const { data: prev, error } = await db.from('newsletter_signups').select('requested_at').eq('email', email).maybeSingle();
  if (error) throw error;
  if (prev && prev.requested_at > ago(RETRY_MINUTES)) {
    // No se manda otro correo, pero el enlace de antes confirma lo último pedido.
    const { error: re } = await db.from('newsletter_signups').update({ requested }).eq('email', email);
    if (re) throw re;
    return json({ ok: true });
  }

  const { count, error: ce } = await db.from('newsletter_signups')
    .select('email', { count: 'exact', head: true }).gt('requested_at', ago(60));
  if (ce) throw ce;
  if ((count ?? 0) >= MAX_PER_HOUR) return json({ error: 'Ahora mismo hay muchas altas. Prueba dentro de una hora.' }, 429);

  const token = crypto.randomUUID();
  const { error: ue } = await db.from('newsletter_signups')
    .upsert({ email, token, requested, requested_at: new Date().toISOString() });
  if (ue) throw ue;
  await sendConfirmation(email, token, requested);
  return json({ ok: true });
}

const expired = () => json({ error: 'Este enlace ya no vale. Vuelve a apuntarte y te mandamos otro.' }, 404);

// deno-lint-ignore no-explicit-any
async function pending(db: any, t: unknown): Promise<{ email: string; requested: Purpose[] } | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(t ?? ''))) return null;
  const { data, error } = await db.from('newsletter_signups').select('email, requested')
    .eq('token', t).gt('requested_at', ago(EXPIRES_DAYS * 1440)).maybeSingle();
  if (error) throw error;
  return data;
}

// deno-lint-ignore no-explicit-any
async function check(db: any, body: Record<string, unknown>): Promise<Response> {
  const row = await pending(db, body.t);
  return row ? json({ ok: true, purposes: row.requested }) : expired();
}

// Suma lo confirmado a lo que ya hubiera: quien tenía el boletín y ahora pide
// la comunidad conserva los dos.
// deno-lint-ignore no-explicit-any
async function confirm(db: any, body: Record<string, unknown>): Promise<Response> {
  const row = await pending(db, body.t);
  if (!row) return expired();
  const now = new Date().toISOString();
  const newsletter = row.requested.includes('newsletter');
  const community = row.requested.includes('community');
  const { error } = await db.from('newsletter_signups').update({
    ...(newsletter ? { confirmed_at: now, consent_text: CONSENT.newsletter, synced_at: null } : {}),
    ...(community ? { community_at: now, community_text: CONSENT.community } : {})
  }).eq('email', row.email);
  if (error) throw error;

  const { data: s, error: se } = await db.from('settings')
    .select('newsletter_list_ids, telegram_group_url, telegram_channel_url').single();
  if (se) console.error('newsletter settings', se);
  // El permiso ya está guardado: si Brevo falla, se reintenta con el próximo boletín.
  if (newsletter) {
    try {
      await syncSignups(db, env('BREVO_API_KEY'), s?.newsletter_list_ids ?? []);
    } catch (err) {
      console.error('newsletter sync', err);
    }
  }
  return json({ ok: true, purposes: row.requested, links: community ? communityLinks(s) : [] });
}

// deno-lint-ignore no-explicit-any
async function isAdmin(db: any, req: Request): Promise<boolean> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token.startsWith('eyJ')) return false;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return false;
  const { data: row } = await db.from('staff').select('role').eq('user_id', data.user.id).maybeSingle();
  return row?.role === 'admin';
}

// deno-lint-ignore no-explicit-any
async function remove(db: any, req: Request, body: Record<string, unknown>): Promise<Response> {
  if (!await isAdmin(db, req)) return json({ error: 'Solo la administración puede quitar suscripciones.' }, 403);
  const email = cleanEmail(body.email);
  if (!email) return json({ error: 'Falta el correo.' }, 400);
  // Si también pidió el boletín en su ficha, ese permiso sigue: no sale de la lista.
  const { data: byItem, error } = await db.rpc('newsletter_item_emails').eq('email', email);
  if (error) throw error;
  if (!byItem.length) {
    const { data: row, error: re } = await db.from('newsletter_signups').select('confirmed_at').eq('email', email).maybeSingle();
    if (re) throw re;
    const { data: s, error: se } = await db.from('settings').select('newsletter_list_ids').single();
    if (se) throw se;
    if (row?.confirmed_at && !await removeFromLists(env('BREVO_API_KEY'), email, s.newsletter_list_ids ?? [])) {
      return json({ error: 'Brevo no ha respondido bien y no se ha quitado nada. Prueben otra vez dentro de un rato.' }, 502);
    }
  }
  const { error: de } = await db.from('newsletter_signups').delete().eq('email', email);
  if (de) throw de;
  return json({ ok: true, still_by_item: byItem.length > 0 });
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
      if (body?.action === 'check') return await check(db, body);
      if (body?.action === 'confirm') return await confirm(db, body);
      if (body?.action === 'remove') return await remove(db, req, body);
      return json({ error: 'action' }, 400);
    } catch (err) {
      console.error('newsletter', err);
      return json({ error: 'No ha funcionado. Prueba otra vez dentro de un rato.' }, 500);
    }
  });
}

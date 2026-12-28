/**
 * team-items · Edge Function
 *
 * Fichas de oficio: las añadió el equipo desde un Excel, sin que la entidad se
 * inscriba.
 *
 *  Administración, con su sesión del panel:
 *   POST {action:"preview", id, subject?, body?}  el correo tal como saldría
 *   POST {action:"send", ids:[…]}                 lo envía. Un solo correo por ficha
 *   POST {action:"logo", url}                     descarga un logo para el panel
 *   POST {action:"delete", id}                    borra la ficha y su imagen
 *  La entidad, con el enlace de su correo:
 *   POST {action:"delete", token}                 borra la ficha y su imagen
 *
 *  Cualquiera, desde la ficha en el mapa:
 *   POST {action:"request_link", id}             manda el enlace propio al correo
 *                                                de contacto que consta en la ficha
 *
 * Abrir el enlace no borra nada: la página pide confirmar y hace este POST.
 *
 * Secretos: BREVO_API_KEY, MAIL_FROM, OWNER_URL (mi-ficha/), SITE_NAME, SITE_URL.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';
import { brevo } from '../_shared/brevo.ts';
import { buildLinkMail, buildMail } from './mail.ts';

const env = (k: string, d = '') => Deno.env.get(k) ?? d;
const BUCKET = 'item-images';
const MAX_SEND = 50;
const MAX_LOGO = 5_000_000;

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
const db = createClient(env('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false } });

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, apikey, authorization, x-client-info'
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

function sender() {
  const site = env('SITE_NAME', 'Archipiélago Vivo');
  const m = env('MAIL_FROM').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].trim() || site, email: m[2] } : { name: site, email: env('MAIL_FROM').trim() };
}

async function adminId(req: Request): Promise<string | null> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token.startsWith('eyJ')) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: row } = await db.from('staff').select('role').eq('user_id', data.user.id).maybeSingle();
  return row?.role === 'admin' ? data.user.id : null;
}

async function mailFor(id: string, draft: { subject?: string; body?: string } = {}) {
  const [{ data: item, error }, { data: link }, { data: settings }, { data: type }] = await Promise.all([
    db.from('items').select('*').eq('id', id).maybeSingle(),
    db.from('team_item_links').select('*').eq('item_id', id).maybeSingle(),
    db.from('settings').select('*').single(),
    db.from('item_types').select('fields').eq('slug', 'entidad').single()
  ]);
  if (error) throw error;
  if (!item || !link) throw new Error('No es una ficha añadida por el equipo');
  const subject = draft.subject ?? settings?.team_mail_subject;
  const body = draft.body ?? settings?.team_mail_body;
  if (!subject?.trim() || !body?.trim()) throw new Error('Falta el asunto o el texto del correo');
  const site = env('SITE_URL', 'https://archipielagovivo.org').replace(/\/+$/, '');
  return {
    item, link,
    mail: buildMail({
      site: env('SITE_NAME', 'Archipiélago Vivo'), siteUrl: site, privacyUrl: `${site}/privacidad.html`,
      mapUrl: settings?.public_map_url ?? '',
      // En el fragmento (#), que no llega a los registros de ningún servidor.
      link: `${env('OWNER_URL')}#ficha=${link.token}`,
      subject, body, item, fields: type?.fields ?? []
    })
  };
}

async function sendOne(id: string, by: string): Promise<string> {
  const { item, mail } = await mailFor(id);
  const to = item.contributor_email;
  if (!to) return 'no_email';
  if (item.team_state !== 'unclaimed' || item.status !== 'active') return 'answered';

  // Se apunta antes de enviar: dos pulsaciones a la vez no mandan dos correos.
  const { data: mine, error } = await db.from('team_item_links')
    .update({ sent_at: new Date().toISOString(), sent_to: to, sent_by: by })
    .eq('item_id', id).is('sent_at', null).select('item_id');
  if (error) throw error;
  if (!mine?.length) return 'already_sent';

  let res: Response;
  try {
    res = await brevo(env('BREVO_API_KEY'), 'POST', '/smtp/email', {
      sender: sender(), to: [{ email: to }], subject: mail.subject, htmlContent: mail.html, textContent: mail.text
    });
  } catch (err) {
    // Sin respuesta no se sabe si salió: queda como enviado para no repetirlo.
    console.error('team-items send', id, err);
    return 'unknown';
  }
  if (res.ok) return 'sent';
  console.error('team-items send', id, res.status, await res.text());
  await db.from('team_item_links').update({ sent_at: null, sent_to: null, sent_by: null }).eq('item_id', id);
  return 'failed';
}

// No dice si la ficha existe, si tiene correo ni cuál es.
async function requestLink(id: string): Promise<void> {
  const { data, error } = await db.rpc('request_team_item_link', { p_item: id });
  if (error) throw error;
  const row = data?.[0];
  if (!row) return;
  const mail = buildLinkMail({ site: env('SITE_NAME', 'Archipiélago Vivo'), name: row.name, link: `${env('OWNER_URL')}#ficha=${row.token}` });
  const res = await brevo(env('BREVO_API_KEY'), 'POST', '/smtp/email', {
    sender: sender(), to: [{ email: row.email }], subject: mail.subject, htmlContent: mail.html, textContent: mail.text
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
}

async function remove(id: string): Promise<boolean> {
  const { data: item, error } = await db.from('items').select('id, img').eq('id', id).not('team_state', 'is', null).maybeSingle();
  if (error) throw error;
  if (!item) return false;
  const bucket = db.storage.from(BUCKET);
  const { data: files, error: le } = await bucket.list(id);
  if (le) throw le;
  const paths = (files ?? []).map((f) => `${id}/${f.name}`);
  if (item.img?.startsWith('pending/')) paths.push(item.img);
  if (paths.length) {
    const { error: re } = await bucket.remove(paths);
    if (re) throw re;
  }
  const { data, error: de } = await db.rpc('delete_team_item', { p_item: id });
  if (de) throw de;
  return data === true;
}

// El tipo que dice el servidor falla a menudo: se mira cómo empieza el archivo.
function isImage(b: Uint8Array): boolean {
  const start = String.fromCharCode(...b.subarray(0, 1000));
  return /^(\x89PNG|\xff\xd8\xff|GIF8|RIFF....WEBP|....ftypavi[fs]|\x00\x00\x01\x00)/s.test(start) ||
    /^[^a-z]*<(\?xml|!--|!doctype svg|svg)/i.test(start) && /<svg/i.test(new TextDecoder().decode(b));
}

// Muchas webs no dejan que otra página lea sus imágenes desde el navegador.
async function logo(raw: string): Promise<Response> {
  const no = (error: string) => json({ error }, 422);
  let url: URL;
  try { url = new URL(raw); } catch { return no('el enlace está mal escrito'); }
  for (let hop = 0; hop < 5; hop++) {
    // Solo nombres de dominio públicos por https, también tras cada redirección.
    if (url.protocol !== 'https:') return no('el enlace no es https');
    if (url.port || !/\.[a-z][a-z0-9-]*$/i.test(url.hostname) || /\.(local|internal)$/i.test(url.hostname)) return no('el enlace no es de una web pública');
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual', signal: AbortSignal.timeout(10_000),
        // Hay webs que rechazan a quien no dice quién es.
        headers: { accept: 'image/*,*/*;q=0.8', 'user-agent': `Mozilla/5.0 (compatible; ArchipielagoVivo; +${env('SITE_URL', 'https://archipielagovivo.org')})` }
      });
    } catch (err) {
      return no((err as Error).name === 'TimeoutError' ? 'la web tarda demasiado en responder' : 'no se puede conectar con esa web');
    }
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) { await res.body?.cancel(); url = new URL(next, url); continue; }
    if (!res.ok) {
      await res.body?.cancel();
      return no(res.status === 404 || res.status === 410 ? 'en ese enlace no hay nada (error 404)'
        : res.status === 401 || res.status === 403 ? `la web no deja descargarlo (error ${res.status})` : `la web da un error (${res.status})`);
    }
    if (Number(res.headers.get('content-length') ?? 0) > MAX_LOGO) { await res.body?.cancel(); return no('pesa más de 5 MB'); }
    let bytes: ArrayBuffer;
    try { bytes = await res.arrayBuffer(); } catch { return no('la descarga se ha cortado'); }
    if (bytes.byteLength > MAX_LOGO) return no('pesa más de 5 MB');
    if (!isImage(new Uint8Array(bytes))) {
      return no(/html/i.test(res.headers.get('content-type') ?? '') ? 'el enlace lleva a una página, no a una imagen' : 'el archivo no es una imagen que se pueda usar');
    }
    // octet-stream: es lo que supabase-js entrega como Blob.
    return new Response(bytes, { headers: { ...CORS, 'content-type': 'application/octet-stream' } });
  }
  return no('el enlace da demasiadas vueltas');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }

  try {
    if (body.action === 'delete' && body.token) {
      const token = String(body.token);
      const { data: id } = /^[0-9a-f-]{36}$/i.test(token)
        ? await db.rpc('team_item_by_token', { p_token: token }) : { data: null };
      if (!id) return json({ error: 'Este enlace ya no sirve.' }, 404);
      return json({ deleted: await remove(id) });
    }

    if (body.action === 'request_link') {
      await requestLink(String(body.id));
      return json({ ok: true });
    }

    const admin = await adminId(req);
    if (!admin) return json({ error: 'Solo la administración puede hacer esto.' }, 403);
    if (body.action === 'delete') return json({ deleted: await remove(String(body.id)) });
    if (body.action === 'logo') return await logo(String(body.url));
    if (body.action === 'preview') {
      const { item, mail } = await mailFor(String(body.id), { subject: body.subject as string, body: body.body as string });
      // El enlace es de la entidad: en la vista previa no se enseña.
      const hide = (s: string) => s.replace(/#ficha=[0-9a-f-]{36}/gi, '#ficha=ejemplo');
      return json({ to: item.contributor_email, subject: mail.subject, html: hide(mail.html), text: hide(mail.text) });
    }
    if (body.action === 'send') {
      const ids = [...new Set((body.ids as unknown[] ?? []).map(String))];
      if (!ids.length || ids.length > MAX_SEND) return json({ error: `Entre 1 y ${MAX_SEND} fichas cada vez.` }, 400);
      if (!env('BREVO_API_KEY') || !env('MAIL_FROM') || !env('OWNER_URL')) return json({ error: 'Falta configurar el correo.' }, 500);
      const results: Record<string, string> = {};
      for (const id of ids) {
        try { results[id] = await sendOne(id, admin); } catch (err) {
          console.error('team-items', id, err);
          results[id] = 'failed';
        }
      }
      return json({ results });
    }
    return json({ error: 'Acción desconocida' }, 400);
  } catch (err) {
    console.error('team-items', err);
    // El detalle, solo a la administración: las otras acciones son públicas.
    const detail = !body.token && body.action !== 'request_link' && err instanceof Error ? err.message : '';
    return json({ error: detail || 'No se ha podido completar.' }, 500);
  }
});

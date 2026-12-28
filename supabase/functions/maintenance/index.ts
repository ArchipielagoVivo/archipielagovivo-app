/**
 * maintenance · Edge Function
 *
 * Recordatorios de renovación de claves (tabla public.maintenance_tasks).
 *
 *  POST con cabecera x-notify-secret (workflow diario «Mantenimiento»):
 *    - Avisa de cada tarea pendiente 30, 15 y 7 días antes de su fecha y,
 *      a partir de ahí, cada día hasta que se marque como hecha.
 *    - El día 1 de cada mes manda además un resumen de todas las tareas,
 *      que de paso mantiene activa la clave de Brevo.
 *    ?force=1 manda el resumen ya. Con DRY_RUN=true no envía nada.
 *
 *  POST {action:"info"|"done", task, t, due?} desde la página
 *  mantenimiento/ (sin secreto: el enlace del correo lleva un código de
 *  un solo ciclo). "done" pasa la fecha al siguiente ciclo y cambia el código.
 *
 * Secretos: NOTIFY_SECRET, BREVO_API_KEY, MAIL_FROM, MAINTENANCE_EMAIL
 * (quién recibe los avisos; varias separadas por comas), MAINTENANCE_URL
 * (dirección de la página mantenimiento/), SITE_NAME.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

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

const SITE_NAME = env('SITE_NAME', 'Archipiélago Vivo');
const MARKS = [30, 15, 7];
const DAILY_FROM = 7;

type Task = {
  key: string; label: string; instructions: string | null; due_date: string;
  renew_months: number; last_done_at: string | null; last_notified: string | null;
  notified_marks: number[]; done_token: string;
};

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-notify-secret, apikey, authorization',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Fecha de hoy (AAAA-MM-DD) en hora de Canarias. */
export function todayIso(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Atlantic/Canary' }).format(now);
}
export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso + 'T00:00:00Z') - Date.parse(fromIso + 'T00:00:00Z')) / 86400000);
}
export function addMonths(iso: string, months: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

/** ¿Toca avisar hoy? Devuelve la marca (30/15/7) que se cumple, 'daily' o null. */
export function reminderDue(t: Pick<Task, 'due_date' | 'last_notified' | 'notified_marks'>, today: string): number | 'daily' | null {
  if (t.last_notified === today) return null;
  const left = daysBetween(today, t.due_date);
  if (left <= DAILY_FROM) return 'daily';
  const mark = MARKS.filter((m) => left <= m && !t.notified_marks.includes(m)).sort((a, b) => a - b)[0];
  return mark ?? null;
}

function linkFor(t: Task): string {
  const base = env('MAINTENANCE_URL');
  if (!base) return '';
  return `${base}${base.includes('?') ? '&' : '?'}task=${encodeURIComponent(t.key)}&t=${t.done_token}`;
}

function stateText(left: number): string {
  if (left < 0) return `caducó hace ${-left} ${-left === 1 ? 'día' : 'días'}`;
  if (left === 0) return 'caduca hoy';
  return `quedan ${left} ${left === 1 ? 'día' : 'días'}`;
}

function fmt(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function taskBlock(t: Task, today: string): { html: string; text: string } {
  const left = daysBetween(today, t.due_date);
  const link = linkFor(t);
  const urgent = left <= DAILY_FROM;
  return {
    html: `<div style="border:1px solid ${urgent ? '#d9822b' : '#ccc'};border-radius:8px;padding:12px 16px;margin:12px 0">
  <p style="margin:0 0 4px"><strong>${esc(t.label)}</strong></p>
  <p style="margin:0 0 8px">Fecha límite: ${fmt(t.due_date)} · <strong>${esc(stateText(left))}</strong></p>
  ${t.instructions ? `<p style="margin:0 0 8px;color:#444;white-space:pre-line">${esc(t.instructions)}</p>` : ''}
  ${link ? `<p style="margin:0"><a href="${esc(link)}" style="display:inline-block;background:#0f5c6e;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Ya está hecho</a></p>` : ''}
</div>`,
    text: `- ${t.label}\n  Fecha límite: ${fmt(t.due_date)} (${stateText(left)})\n` +
      (t.instructions ? `  ${t.instructions}\n` : '') + (link ? `  Marcar como hecho: ${link}\n` : ''),
  };
}

async function sendMail(subject: string, html: string, text: string) {
  const to = env('MAINTENANCE_EMAIL').split(/[,;\s]+/).filter(Boolean).map((email) => ({ email }));
  if (!to.length) throw new Error('Falta MAINTENANCE_EMAIL');
  const from = env('MAIL_FROM');
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const sender = m ? { name: m[1].trim() || SITE_NAME, email: m[2] } : { name: SITE_NAME, email: from.trim() };
  if (env('DRY_RUN') === 'true') return { dry_run: true, to, subject };
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env('BREVO_API_KEY'), 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender, to, subject, htmlContent: html, textContent: text }),
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
  return { sent: true };
}

function wrap(title: string, inner: string) {
  return `<div style="font-family:system-ui,sans-serif;max-width:560px;line-height:1.5">
<h2 style="font-size:18px">${esc(title)}</h2>${inner}
<p style="color:#777;font-size:13px">Al pulsar «Ya está hecho» se abre una página para confirmar y poner la nueva fecha; los avisos de esa tarea paran hasta el siguiente ciclo.</p></div>`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const db = createClient(env('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false } });
  const url = new URL(req.url);
  const today = todayIso();

  // ---------- Página «Ya está hecho» ----------
  if (!req.headers.get('x-notify-secret')) {
    let body: { action?: string; task?: string; t?: string; due?: string };
    try { body = await req.json(); } catch { return json({ error: 'json' }, 400); }
    if (!body.task || !body.t || !/^[0-9a-f-]{36}$/i.test(body.t)) return json({ error: 'enlace' }, 400);
    const { data: task } = await db.from('maintenance_tasks').select('*')
      .eq('key', body.task).eq('done_token', body.t).maybeSingle();
    if (!task) return json({ error: 'Este enlace ya se usó o no es válido.' }, 404);
    const t = task as Task;
    const suggested = addMonths(t.due_date < today ? today : t.due_date, t.renew_months);
    if (body.action === 'info') {
      return json({ label: t.label, instructions: t.instructions, due_date: t.due_date, suggested_due: suggested, days_left: daysBetween(today, t.due_date) });
    }
    if (body.action === 'done') {
      const due = body.due && /^\d{4}-\d{2}-\d{2}$/.test(body.due) ? body.due : suggested;
      if (daysBetween(today, due) < 1) return json({ error: 'La nueva fecha tiene que ser posterior a hoy.' }, 400);
      const { error } = await db.from('maintenance_tasks').update({
        due_date: due, last_done_at: new Date().toISOString(), last_notified: null,
        notified_marks: [], done_token: crypto.randomUUID(), updated_at: new Date().toISOString(),
      }).eq('key', t.key).eq('done_token', t.done_token);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, label: t.label, due_date: due });
    }
    return json({ error: 'action' }, 400);
  }

  // ---------- Ejecución diaria ----------
  if (req.headers.get('x-notify-secret') !== env('NOTIFY_SECRET') || !env('NOTIFY_SECRET')) {
    return json({ error: 'unauthorized' }, 401);
  }
  const { data, error } = await db.from('maintenance_tasks').select('*').order('due_date');
  if (error) return json({ error: error.message }, 500);
  const tasks = (data ?? []) as Task[];
  const result: Record<string, unknown> = { today };

  const due = tasks.map((t) => ({ t, why: reminderDue(t, today) })).filter((x) => x.why !== null);
  if (due.length) {
    const blocks = due.map(({ t }) => taskBlock(t, today));
    const minLeft = Math.min(...due.map(({ t }) => daysBetween(today, t.due_date)));
    const subject = `${minLeft <= DAILY_FROM ? '⚠️ ' : ''}${due.length === 1 ? due[0].t.label : 'Renovar claves'} · ${stateText(minLeft)} · ${SITE_NAME}`;
    result.reminder = await sendMail(subject,
      wrap('Recordatorio de mantenimiento', blocks.map((b) => b.html).join('')),
      `Recordatorio de mantenimiento de ${SITE_NAME}\n\n${blocks.map((b) => b.text).join('\n')}`);
    if (env('DRY_RUN') !== 'true') {
      for (const { t, why } of due) {
        const marks = typeof why === 'number'
          ? [...new Set([...t.notified_marks, ...MARKS.filter((m) => m >= why)])]
          : t.notified_marks;
        await db.from('maintenance_tasks').update({ last_notified: today, notified_marks: marks }).eq('key', t.key);
      }
    }
    result.reminded = due.map(({ t }) => t.key);
  }

  // Resumen mensual (día 1) aunque no toque ningún aviso.
  if ((today.endsWith('-01') || url.searchParams.get('force') === '1') && !due.length) {
    const blocks = tasks.map((t) => taskBlock(t, today));
    result.monthly = await sendMail(`Revisión mensual de claves · ${SITE_NAME}`,
      wrap('Revisión mensual de claves', blocks.map((b) => b.html).join('') +
        '<p style="color:#777;font-size:13px">Este correo también mantiene activa la clave de Brevo, que se desactiva tras 90 días sin uso.</p>'),
      `Revisión mensual de claves de ${SITE_NAME}\n\n${blocks.map((b) => b.text).join('\n')}`);
  }
  return json(result);
});

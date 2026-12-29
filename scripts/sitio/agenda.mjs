/**
 * ARCHIPIÉLAGO VIVO · ¿Va la agenda en el menú?
 *
 * Sí desde que haya una actividad publicada, futura o pasada.
 * La página agenda.html existe siempre. sitio/menu.js hace la misma pregunta.
 */
export async function agendaActiva(cfg) {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/public_activities?select=id&limit=1`, {
    headers: { apikey: cfg.supabaseAnonKey }, signal: AbortSignal.timeout(30000)
  });
  // Aún sin la migración de la agenda.
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`Supabase ${res.status} al leer la agenda`);
  return (await res.json()).length > 0;
}

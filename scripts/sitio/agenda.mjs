/**
 * ARCHIPIÉLAGO VIVO · ¿Va la agenda en el menú?
 *
 * Sí mientras haya alguna actividad por venir (o en marcha) sin cancelar.
 * La página agenda.html existe siempre. sitio/menu.js hace la misma pregunta.
 */
export async function agendaActiva(cfg) {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.agenda.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/public_activities?select=id&cancelled=is.false&ends_on=gte.${hoy}&limit=1`, {
    headers: { apikey: cfg.supabaseAnonKey }, signal: AbortSignal.timeout(30000)
  });
  // Aún sin la migración de la agenda.
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`Supabase ${res.status} al leer la agenda`);
  return (await res.json()).length > 0;
}

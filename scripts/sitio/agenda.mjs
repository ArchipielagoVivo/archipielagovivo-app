/**
 * ARCHIPIÉLAGO VIVO · ¿Va la agenda en el menú?
 *
 * Sí cuando se han publicado al menos agenda.menuFrom actividades (config/site.js)
 * y queda alguna por venir. Las pasadas cuentan, para que no entre y salga del
 * menú cada vez que termina una. La página agenda.html existe siempre.
 */
export const vaEnMenu = (finales, hoy, minimo) => finales.length >= minimo && finales.some((d) => d >= hoy);

export async function agendaActiva(cfg) {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/public_activities?select=ends_on&cancelled=is.false&order=ends_on.desc&limit=1000`, {
    headers: { apikey: cfg.supabaseAnonKey }, signal: AbortSignal.timeout(30000)
  });
  // Aún sin la migración de la agenda.
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`Supabase ${res.status} al leer la agenda`);
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.agenda.timeZone }).format(new Date());
  return vaEnMenu((await res.json()).map((a) => a.ends_on), hoy, cfg.agenda.menuFrom);
}

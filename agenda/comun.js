/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Cómo se escribe una actividad
 * Fecha, lugar, coste y modalidad en palabras. Lo usan la agenda, el mapa,
 * mi-ficha/ y el panel. Las fechas y horas son las de Canarias, tal como se
 * guardan: «2027-02-01» y «10:00». Devuelve texto sin escapar, salvo contactHtml.
 */
window.AVAgenda = (() => {
  'use strict';

  const cfg = window.MAPA_CONFIG || {};
  const zone = (cfg.agenda || {}).timeZone || 'Atlantic/Canary';
  const locale = cfg.locale || 'es';
  // Se trabaja en UTC para que la zona de quien mira no cambie el día.
  const date = (d) => new Date(d + 'T00:00:00Z');
  const fmt = (options) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options });
  const long = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
  const dayMonth = fmt({ day: 'numeric', month: 'long' });

  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const time = (t) => (t ? String(t).slice(0, 5) : '');
  const addDays = (d, n) => new Date(date(d).getTime() + n * 86400000).toISOString().slice(0, 10);
  // Sin fecha de fin, la misma fecha lejanísima que da public_activities.
  const lastDay = (a) => (a.open_ended ? '9999-12-31' : a.ends_on || a.starts_on);
  // Empieza por la noche y acaba de madrugada: cuenta como un solo día.
  const overnight = (a) => Boolean(a.starts_at && a.ends_at) && lastDay(a) === addDays(a.starts_on, 1) && time(a.ends_at) <= time(a.starts_at);
  const several = (a) => !a.open_ended && lastDay(a) !== a.starts_on && !overnight(a);
  const year = (d) => (d.slice(0, 4) === today().slice(0, 4) ? '' : ' de ' + d.slice(0, 4));

  function hours(a) {
    if (!a.starts_at) return '';
    return a.ends_at ? `de ${time(a.starts_at)} a ${time(a.ends_at)}` : `a las ${time(a.starts_at)}`;
  }
  function when(a) {
    const end = lastDay(a);
    const days = a.open_ended ? `Desde el ${dayMonth.format(date(a.starts_on))}${year(a.starts_on)}` : several(a)
      ? `Del ${a.starts_on.slice(0, 7) === end.slice(0, 7) ? date(a.starts_on).getUTCDate() : dayMonth.format(date(a.starts_on)) + (a.starts_on.slice(0, 4) === end.slice(0, 4) ? '' : year(a.starts_on))} al ${dayMonth.format(date(end))}${year(end)}`
      : long.format(date(a.starts_on)).replace(/^./, (c) => c.toUpperCase()) + year(a.starts_on);
    return [days, hours(a)].filter(Boolean).join(', ');
  }

  const MODES = { in_person: 'Presencial', online: 'Online', hybrid: 'Híbrida' };
  const COSTS = { free: 'Gratis', donation: 'Aportación voluntaria', paid: 'De pago' };
  const cost = (a) => (a.cost === 'paid' ? a.price || COSTS.paid : COSTS[a.cost] || '');
  // De public_activities (area, locality) o de my_activities (location: «Isla > Municipio»).
  const town = (a) => (a.location ? String(a.location).split(' > ').reverse().join(', ') : [a.locality, a.area].filter(Boolean).join(', '));
  function where(a) {
    if (a.mode === 'online') return MODES.online;
    return [a.address, town(a)].filter(Boolean).join(', ') + (a.mode === 'hybrid' ? ' · También online' : '');
  }

  // El punto exacto, si lo hay; si no, se busca la dirección.
  const mapUrl = (a) => (typeof a.lat === 'number' ? `https://www.openstreetmap.org/?mlat=${a.lat}&mlon=${a.lon}#map=17/${a.lat}/${a.lon}`
    : 'https://www.openstreetmap.org/search?query=' + encodeURIComponent([a.address, town(a)].filter(Boolean).join(', ')));

  // Sin ficha (item_id), la puso el equipo a nombre de quien no está en el mapa.
  const note = (a) => (a.item_id ? '' : `Añadido por el equipo de ${cfg.name}`);

  // Cancelada o aplazada. Lo de antes de los avisos solo trae `cancelled`.
  const NOTICES = { cancelled: 'Cancelada', postponed: 'Aplazada' };
  const notice = (a) => (NOTICES[a.notice] ? a.notice : a.cancelled ? 'cancelled' : '');
  // La banda en diagonal sobre el cartel, en SVG. Texto y colores, en config/site.js.
  function band(a) {
    const b = notice(a) && ((cfg.agenda || {}).bands || {})[notice(a)];
    return !b ? '' : `<svg xmlns="http://www.w3.org/2000/svg" class="av-band" width="1000" height="560" viewBox="0 0 1000 560" aria-hidden="true"><g transform="translate(500 280) rotate(-19)"><path d="M-800-105H800V105H-800Z" fill="${esc(b.color)}" stroke="#fff" stroke-width="16"/><text x="0" y="55" text-anchor="middle" textLength="780" lengthAdjust="spacingAndGlyphs" font-family="Arial, Helvetica, sans-serif" font-size="154" font-weight="700" fill="#fff">${esc(b.text)}</text></g></svg>`;
  }

  // La página de cada actividad, con su vista previa para las redes. Se crea al
  // publicar la web (scripts/fichas/actividad.mjs); hasta entonces, 404.html lleva a la agenda.
  const pageUrl = (a) => new URL(a.path ? `/agenda/${a.path}/` : `/agenda.html#actividad-${a.id}`, (cfg.agenda || {}).publicUrl).href;

  // El enlace de la actividad, salvo que lleve a la propia agenda o a esta misma
  // actividad: quien lo pulsa ya está ahí.
  function outside(a, value) {
    let u, own;
    try { u = new URL(value); own = new URL((cfg.agenda || {}).publicUrl); } catch { return value || ''; }
    if (u.hostname.replace(/^www\./, '') !== own.hostname.replace(/^www\./, '')) return value;
    const path = u.pathname.replace(/\/+$/, '');
    if (path === own.pathname || path === '/agenda') return '';
    if (!path.startsWith('/agenda/')) return value;
    const route = path.slice(8);
    // canarias/<isla>/<día>/<actividad>: solo se deja si es otra actividad.
    return route.split('/').length < 4 || [a.path, ...(a.old_paths || [])].includes(route) ? '' : value;
  }

  // Contacto público, en HTML: correo, teléfono, enlace o, si no se reconoce, texto.
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function contactHtml(value) {
    const v = String(value || '').trim();
    if (/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[a-z]{2,}$/i.test(v)) return `<a href="mailto:${esc(v)}">${esc(v)}</a>`;
    if (/^\+?[\d\s.-]{9,20}$/.test(v)) return `<a href="tel:${esc(v.replace(/[^\d+]/g, ''))}">${esc(v)}</a>`;
    if (/^https?:\/\/\S+$/i.test(v)) return `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v.replace(/^https?:\/\/(www\.)?|\/$/gi, ''))}</a>`;
    return esc(v);
  }

  return { NOTICES, notice, band, contactHtml, mapUrl, outside, pageUrl, note, today, addDays, date, fmt, time, lastDay, overnight, several, hours, when, where, town, cost, zone, MODES, COSTS };
})();

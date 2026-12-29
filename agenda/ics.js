/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Una actividad como archivo de calendario (.ics)
 * A es window.AVAgenda (comun.js).
 */
export function ics(a, A, stamp = new Date()) {
  const text = (s) => String(s ?? '').replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
  const day = (d) => d.replaceAll('-', '');
  // Hora de Canarias → UTC, que entienden todos los calendarios.
  const utc = (d, t) => {
    const guess = new Date(`${d}T${A.time(t)}:00Z`);
    const local = new Intl.DateTimeFormat('sv-SE', { timeZone: A.zone, dateStyle: 'short', timeStyle: 'medium' }).format(guess);
    const real = new Date(guess.getTime() - (new Date(local.replace(' ', 'T') + 'Z') - guess));
    return real.toISOString().replace(/[-:]|\.\d+/g, '');
  };
  const whole = !a.starts_at || A.several(a);
  const end = a.open_ended ? a.starts_on : a.ends_on;      // sin fin, solo el día en que empieza
  const url = A.pageUrl(a);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Archipielago Vivo//Agenda//ES', 'BEGIN:VEVENT',
    `UID:actividad-${a.id}@archipielagovivo.org`, `DTSTAMP:${stamp.toISOString().replace(/[-:]|\.\d+/g, '')}`,
    ...(whole ? [`DTSTART;VALUE=DATE:${day(a.starts_on)}`, `DTEND;VALUE=DATE:${day(A.addDays(end, 1))}`]
      : [`DTSTART:${utc(a.starts_on, a.starts_at)}`, ...(a.ends_at ? [`DTEND:${utc(end, a.ends_at)}`] : [])]),
    `SUMMARY:${text(a.title)}`, `LOCATION:${text(a.mode === 'online' ? A.outside(a, a.join_url) || A.outside(a, a.url) || 'Online' : [a.address, A.town(a)].filter(Boolean).join(', '))}`,
    ...(a.mode !== 'online' && typeof a.lat === 'number' ? [`GEO:${a.lat};${a.lon}`] : []),
    `DESCRIPTION:${text([`${A.when(a)}. Organiza ${a.item_name}. ${A.cost(a)}.`, A.note(a), a.description, a.join_url && 'Videoconferencia: ' + a.join_url, a.contact && 'Contacto: ' + a.contact, url].filter(Boolean).join('\n\n'))}`,
    `URL:${url}`, 'END:VEVENT', 'END:VCALENDAR'];
  // Cada línea, de 75 bytes como mucho; se corta sin partir una letra.
  const fold = (line) => {
    const out = [];
    let cur = '', size = 0;
    for (const ch of line) {
      const n = new TextEncoder().encode(ch).length;
      if (size + n > 74) { out.push(cur); cur = ' '; size = 1; }
      cur += ch; size += n;
    }
    return [...out, cur].join('\r\n');
  };
  return lines.map(fold).join('\r\n') + '\r\n';
}

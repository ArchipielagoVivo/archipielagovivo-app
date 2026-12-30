/*
 * ARCHIPIÉLAGO VIVO · PANEL · ENLACES Y TELÉFONOS QUE NO FUNCIONAN
 * El mapa no da error con una red mal escrita: no enseña su icono. Aquí se
 * dice cuáles son y cómo escribirlos. Solo mira cómo están escritos, no si la
 * página existe. Mismo criterio que safeUrl y socialUrl en map/map.js: si se
 * cambia uno, cambiar el otro (lo comprueba admin/links.test.mjs).
 */
const BROKEN_NUMBER = /^\d+(\.\d+)?E\+?\d+$/i;

// Excel guarda los números largos como «6.97289226E8»: se dejan enteros.
export const plainNumber = (raw) => (/^-?\d+(\.\d+)?E[+-]?\d+$/i.test(raw) ? String(Number(raw)) : raw);

const isUrl = (v) => /^https?:\/\//i.test(v) || /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(v);
// Redes en las que basta con el usuario.
const BY_USER = ['instagram', 'facebook', 'x', 'tiktok', 'github', 'threads', 'youtube', 'telegram', 'bsky', 'linkedin'];

const damaged = (v) => `El número se estropeó al importarlo. Debería ser ${plainNumber(v)}: compruébenlo y escríbanlo con el prefijo (+34 en España).`;

// Qué le pasa al valor de un campo, o '' si está bien o vacío.
export function linkProblem(field, value) {
  const v = String(value ?? '').trim();
  if (!v || !['url', 'social', 'phone'].includes(field.type)) return '';
  if (field.type === 'phone') {
    if (BROKEN_NUMBER.test(v)) return damaged(v);
    if (!/^\+?[\d\s().-]+$/.test(v)) return 'Al pulsarlo no se puede llamar. Pongan un solo número, sin texto.';
    const digits = v.replace(/\D/g, '').length;
    return digits < 9 || digits > 15 ? 'No parece un teléfono completo. Pongan un solo número.' : '';
  }
  if (field.type === 'url') return isUrl(v) ? '' : 'No es una dirección web y en el mapa no se puede pulsar. Pongan el enlace completo, con https://, o déjenlo vacío.';
  if (field.key === 'whatsapp') {
    if (BROKEN_NUMBER.test(v)) return damaged(v);
    if (/^[6-9]\d{8}$/.test(v.replace(/\s/g, ''))) return 'Falta el prefijo del país y WhatsApp no lo abre: pongan +34 delante si es de España.';
    if (/^\+?[\d\s]+$/.test(v) || isUrl(v)) return '';
    return 'No sale en el mapa. Pongan el número con prefijo (+34…) o el enlace completo.';
  }
  if (isUrl(v) || (BY_USER.includes(field.key) && /^@?[\w.-]+$/.test(v))) return '';
  return BY_USER.includes(field.key)
    ? 'No sale en el mapa. Pongan el enlace completo, o el usuario sin espacios ni tildes.'
    : 'No sale en el mapa. Pongan el enlace completo, con https://.';
}

// Los de una ficha: [{ key, label, problem }].
export const linkProblems = (fields, data) => (fields || [])
  .map((f) => ({ key: f.key, label: f.label, problem: linkProblem(f, data?.[f.key]) }))
  .filter((x) => x.problem);

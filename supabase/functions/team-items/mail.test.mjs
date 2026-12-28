// node --experimental-strip-types --test supabase/functions/team-items/mail.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAnswerMail, buildClaimMail, buildMail, buildTeamMail } from './mail.ts';

const base = {
  site: 'S', siteUrl: 'https://e.org', mapUrl: 'https://e.org/map/', privacyUrl: 'https://e.org/p', link: 'https://e.org/mi-ficha/#ficha=T',
  subject: 'Hola, {name}', body: '**{name}**\n\n{data}\n\n{source}\n\n[Ver]({link})',
  item: { id: 'A', name: 'Huerta <b>', area: 'Tenerife', source_reference: 'https://f.org', private_fields: ['phone'],
    data: { description: 'Una\nhuerta {link}', phone: '922', territory: '4 - Isla', license: 'x', category: ['Arte', 'Mar'] } },
  fields: [{ key: 'description', label: 'Descripción' }, { key: 'phone', label: 'Teléfono' }, { key: 'territory', label: 'Territorio', type: 'select' },
    { key: 'license', label: 'Licencia', public: false }, { key: 'category', label: 'Categoría', type: 'multiselect' }]
};

test('cuenta lo publicado, sin lo privado ni HTML ajeno', () => {
  const { subject, html, text } = buildMail(base);
  assert.equal(subject, 'Hola, Huerta <b>');
  assert.match(text, /- Lugar: Tenerife\n- Descripción: Una huerta \{link\}\n- Territorio: Isla\n- Categoría: Arte, Mar/);
  assert.doesNotMatch(text + html, /922|Licencia/);
  assert.doesNotMatch(html, /Huerta <b>/);
  assert.match(html, /href="https:\/\/e\.org\/mi-ficha\/#ficha=T"/);
  assert.match(text, /Ver: https:\/\/e\.org\/mi-ficha\/#ficha=T/);
});

test('el enlace va aunque se borre de la plantilla', () => {
  assert.match(buildMail({ ...base, body: 'Hola' }).text, /#ficha=T/);
});

test('los avisos de una petición dicen lo que ha pasado y escapan el HTML', () => {
  const m = { site: 'S', name: 'Huerta <b>', email: 'a@b.org', link: 'https://e.org/#reclamo=T' };
  const claim = buildClaimMail({ ...m, kind: 'delete' });
  assert.match(claim.subject, /quitar la ficha/);
  assert.match(claim.text, /#reclamo=T/);
  assert.doesNotMatch(claim.html, /Huerta <b>/);
  assert.match(buildTeamMail({ ...m, kind: 'delete', hid: false }).text, /Sigue en el mapa/);
  assert.match(buildAnswerMail({ ...m, kind: 'delete', approved: false, note: '<i>x' }).html, /Nota del equipo: &lt;i&gt;x/);
  assert.match(buildAnswerMail({ ...m, kind: 'accept', approved: true, link: 'https://e.org/#ficha=T' }).text, /#ficha=T/);
});

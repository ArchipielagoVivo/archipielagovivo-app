// node --experimental-strip-types --test supabase/functions/team-items/mail.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMail } from './mail.ts';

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

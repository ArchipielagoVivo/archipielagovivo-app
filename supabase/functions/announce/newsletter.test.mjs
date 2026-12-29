// node --experimental-strip-types --test supabase/functions/announce/newsletter.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activityWhen, imageUrl, letterHtml, newsletterHtml } from './newsletter.ts';

test('las imágenes guardadas como ruta salen con su dirección completa', () => {
  assert.equal(imageUrl('ABCD/logo 1.png', 'https://x.supabase.co/'),
    'https://x.supabase.co/storage/v1/object/public/item-images/ABCD/logo%201.png');
  assert.equal(imageUrl('https://img.ejemplo.org/a.webp', 'https://x.supabase.co'), 'https://img.ejemplo.org/a.webp');
  assert.equal(imageUrl(null, 'https://x.supabase.co'), null);
});

test('la carta admite su formato y nada de HTML', () => {
  const html = letterHtml('## Hola\nUno\ndos\n\n- **a**\n- [b]({map_url})\n<script>\n[c](javascript:x)', { map_url: 'https://e.org/?a=1&b=2' });
  assert.match(html, /<h2[^>]*>Hola<\/h2>/);
  assert.match(html, /<p[^>]*>Uno<br>dos<\/p>/);
  assert.match(html, /<li[^>]*><strong>a<\/strong><\/li>/);
  assert.match(html, /href="https:\/\/e\.org\/\?a=1&amp;b=2"/);
  assert.doesNotMatch(html, /<script>|href="javascript/);
});

test('todos los boletines llevan la baja y la invitación', () => {
  const base = { site: 'S', siteUrl: 'https://e.org', mapUrl: null, signupUrl: 'https://e.org/boletin/', formUrl: '', contactEmail: '',
    intervalDays: 14, supabaseUrl: 'https://x.supabase.co', entities: [{ id: 'A', name: '<b>', type: 't', img: 'A/logo.jpg', data: {} }], typeLabel: {} };
  for (const intro of [null, 'Hola']) {
    const html = newsletterHtml({ ...base, intro });
    assert.match(html, /href="\{\{ unsubscribe \}\}"/);
    assert.match(html, /href="https:\/\/e\.org\/boletin\/"/);
    assert.match(html, /item-images\/A\/logo\.jpg/);
    assert.match(html, /&lt;b&gt;/);
  }
});

test('las próximas actividades salen con su enlace, también sin fichas nuevas', () => {
  const n = { site: 'S', siteUrl: 'https://e.org', mapUrl: null, signupUrl: '', formUrl: '', contactEmail: '', intervalDays: 14,
    supabaseUrl: 'https://x.supabase.co', intro: null, entities: [], typeLabel: {}, agendaUrl: 'https://e.org/agenda.html',
    activities: [{ id: 7, path: 'canarias/tenerife/2027-02-01/taller-b', title: 'Taller <b>', item_name: 'La Huerta', mode: 'in_person', area: 'Tenerife', starts_on: '2027-02-01', ends_on: '2027-02-01', starts_at: '10:00:00' }] };
  const html = newsletterHtml(n);
  assert.match(html, /href="https:\/\/e\.org\/agenda\/canarias\/tenerife\/2027-02-01\/taller-b\/"[^>]*>Taller &lt;b&gt;</);
  assert.match(html, /Lunes, 1 de febrero, a las 10:00/);
  assert.doesNotMatch(html, /Nuevas incorporaciones/);
  assert.doesNotMatch(newsletterHtml({ ...n, activities: [] }), /Próximas actividades/);
  assert.equal(activityWhen({ starts_on: '2027-02-27', ends_on: '2027-03-01' }), 'Del 27 de febrero al 1 de marzo');
});

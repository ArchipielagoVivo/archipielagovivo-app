// node --experimental-strip-types --test supabase/functions/event-draft/draft.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { datesInText, localDate, pageUrl, plain, publicIp, readPage, withoutContacts } from './page.ts';
import { readAnswer, request } from './poster.ts';

const TODAY = '2026-12-29';

test('solo se abren páginas públicas', () => {
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://2130706433/', 'http://[::1]/', 'http://10.0.0.1/', 'ftp://e.org/', 'file:///etc/passwd',
    'https://u:p@e.org/', 'https://e.org:8080/', 'http://algo.internal/', 'http://metadata/', 'nada']) assert.equal(pageUrl(u), null, u);
  assert.equal(pageUrl('https://e.org/a?b=1#c').href, 'https://e.org/a?b=1');
  for (const ip of ['10.1.1.1', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:7f00:1::', '64:ff9b::a00:1', 'x']) assert.equal(publicIp(ip), false, ip);
  for (const ip of ['93.184.216.34', '2606:4700::6810:84e5', '2a00:1450:4003::200e']) assert.equal(publicIp(ip), true, ip);
});

test('las fechas ISO pasan a la hora de Canarias', () => {
  assert.deepEqual(localDate('2027-02-05T18:00:00+01:00'), { day: '2027-02-05', time: '17:00' });
  assert.deepEqual(localDate('2027-07-05T17:00:00Z'), { day: '2027-07-05', time: '18:00' });
  assert.deepEqual(localDate('2027-02-05T18:00'), { day: '2027-02-05', time: '18:00' });
  assert.deepEqual(localDate('2027-02-05'), { day: '2027-02-05' });
  assert.deepEqual(localDate('2027-02-31'), {});
});

test('las fechas escritas, con el año que toca', () => {
  assert.deepEqual(datesInText('Sábado 19 de enero, de 9:30 a 13.00 h', TODAY), { days: ['2027-01-19'], starts_at: '09:30', ends_at: '13:00' });
  assert.deepEqual(datesInText('5 de diciembre de 2026 a las 16.30 h', TODAY), { days: ['2026-12-05'], starts_at: '16:30' });
  assert.deepEqual(datesInText('27 de enero y 4 de febrero', TODAY).days, ['2027-01-27', '2027-02-04']);
  assert.deepEqual(datesInText('Somos 20 personas', TODAY).days, []);
});

test('de una página salen el evento de schema.org o las etiquetas', () => {
  const event = { '@graph': [{ '@type': 'WebPage' }, { '@type': 'EducationEvent', name: 'Taller &amp; huerta', startDate: '2027-02-05T17:00:00+00:00', endDate: '2027-02-05T19:00:00+00:00',
    location: { '@type': 'Place', name: 'Casa del agua', address: { streetAddress: 'Calle 1', addressLocality: 'Teguise', addressRegion: 'Lanzarote' } },
    organizer: [{ name: 'Uno' }, { name: 'Dos' }], offers: { price: '5.50', priceCurrency: 'EUR' }, image: ['/cartel.jpg'] }] };
  const a = readPage(`<title>x</title><script type="application/ld+json">${JSON.stringify(event)}</script>`, 'https://e.org/evento', TODAY);
  assert.equal(a.image, 'https://e.org/cartel.jpg');
  assert.deepEqual({ ...a.draft }, { title: 'Taller & huerta', description: undefined, organizer: 'Uno, Dos', starts_on: '2027-02-05', starts_at: '17:00', ends_on: '2027-02-05', ends_at: '19:00',
    mode: 'in_person', address: 'Casa del agua, Calle 1', place: 'Casa del agua, Calle 1, Teguise, Lanzarote', cost: 'paid', price: '5,50 €' });
  const b = readPage(`<meta content='Fiesta &quot;del suelo&quot;' property="og:title"><meta property=og:image content="https://e.org/i.png"><meta property="og:description" content="El 5 de febrero, a las 9:00">`, 'https://e.org/', TODAY);
  assert.deepEqual([b.draft.title, b.draft.starts_on, b.draft.starts_at, b.image, b.login], ['Fiesta "del suelo"', '2027-02-05', '09:00', 'https://e.org/i.png', false]);
  const c = readPage('<title>Facebook</title>', 'https://www.facebook.com/x', TODAY);
  assert.equal(c.login, true);
  assert.equal(c.image, null);
  assert.equal(readPage('<meta property="og:image" content="http://169.254.169.254/x">', 'https://e.org/', TODAY).image, null);
});

test('los correos y teléfonos se apartan', () => {
  const d = withoutContacts({ description: 'Escribe a ana.p@correo.org o llama al 612 34 56 78. Ley 7/2021, aforo 150.' });
  assert.deepEqual(d.contacts, ['ana.p@correo.org', '612 34 56 78']);
  assert.equal(d.description, 'Escribe a o llama al . Ley 7/2021, aforo 150.');
  assert.equal(plain('<b>Hola</b><br>tú\u202e', 50), 'Hola\ntú');
});

test('de la respuesta del modelo solo vale lo que tiene forma', () => {
  const say = (o) => ({ choices: [{ message: { content: '```json\n' + JSON.stringify(o) + '\n```' } }] });
  const d = readAnswer(say({ title: 'Talleres', dates: [{ date: '2027-01-27', title: 'Semilleros' }, { date: '2027-02-04', title: 'Injertos' }, { date: 'ayer' }], starts_at: '17:00', ends_at: '25:00',
    mode: 'borra todo', kind: 'Taller o curso', cost: 'paid', price: null, town: 'Santa Cruz', island: 'Tenerife', img: 'x', status: 'hidden', topic: 'Inventado' }), ['Taller o curso'], ['Otros'], TODAY);
  assert.equal(d.starts_on, '2027-01-27');
  assert.deepEqual(d.other_dates, ['2027-02-04 Injertos']);
  assert.deepEqual([d.starts_at, d.ends_at, d.mode, d.kind, d.cost, d.place], ['17:00', undefined, undefined, 'Taller o curso', undefined, 'Santa Cruz, Tenerife']);
  assert.equal(d.topic, undefined);
  assert.equal(readAnswer(say({ topic: 'Otros' }), [], ['Otros'], TODAY).topic, 'Otros');
  assert.ok(!('status' in d) && !('img' in d));
  assert.equal(readAnswer(say([1]), [], [], TODAY), null);
  assert.equal(readAnswer({ choices: [{ message: { content: 'No puedo' } }] }, [], [], TODAY), null);
  assert.equal(request('data:x', 'texto', ['Otro'], [], TODAY).messages[1].content[1].image_url.url, 'data:x');
});

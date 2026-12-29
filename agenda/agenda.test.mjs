// node --test agenda/agenda.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { ics } from './ics.js';

const window = { MAPA_CONFIG: { name: 'Vivo', locale: 'es', agenda: { publicUrl: 'https://e.org/agenda.html', timeZone: 'Atlantic/Canary' } } };
vm.runInNewContext(await readFile(new URL('./comun.js', import.meta.url), 'utf8'), { window, Intl, Date, URL });
const A = window.AVAgenda;
const base = { id: 7, item_id: 'AAAAAAAA', path: 'canarias/lanzarote/2027-02-01/taller-de-semillas-1', title: 'Taller; de semillas, 1', item_name: 'La Huerta', mode: 'in_person', cost: 'free', address: 'Plaza 1', locality: 'Teguise', area: 'Lanzarote' };

test('las fechas se leen bien', () => {
  const y = Number(A.today().slice(0, 4)) + 1;
  assert.match(A.when({ starts_on: `${y}-02-01`, ends_on: null, starts_at: '10:00:00', ends_at: '12:00:00' }), new RegExp(`^[A-ZÁ]\\S+, 1 de febrero de ${y}, de 10:00 a 12:00$`));
  assert.equal(A.when({ starts_on: `${y}-02-03`, ends_on: `${y}-02-04` }), `Del 3 al 4 de febrero de ${y}`);
  assert.equal(A.when({ starts_on: `${y}-02-27`, ends_on: `${y}-03-01` }), `Del 27 de febrero al 1 de marzo de ${y}`);
  // De noche a la madrugada siguiente es un solo día.
  assert.match(A.when({ starts_on: `${y}-02-03`, ends_on: `${y}-02-04`, starts_at: '22:00', ends_at: '03:00' }), /, 3 de febrero.*de 22:00 a 03:00$/);
});

test('lugar y coste', () => {
  assert.equal(A.where(base), 'Plaza 1, Teguise, Lanzarote');
  assert.equal(A.where({ mode: 'hybrid', address: 'Plaza 1', location: 'Lanzarote > Teguise' }), 'Plaza 1, Teguise, Lanzarote · También online');
  assert.equal(A.where({ mode: 'online' }), 'Online');
  assert.equal(A.cost({ cost: 'paid', price: '5 €' }), '5 €');
  assert.equal(A.cost({ cost: 'donation' }), 'Aportación voluntaria');
});

test('el contacto se enlaza sin dejar pasar HTML', () => {
  assert.equal(A.contactHtml('hola@e.org'), '<a href="mailto:hola@e.org">hola@e.org</a>');
  assert.equal(A.contactHtml('922 00 00 00'), '<a href="tel:922000000">922 00 00 00</a>');
  assert.match(A.contactHtml('https://t.me/grupo'), /^<a href="https:\/\/t\.me\/grupo"[^>]*>t\.me\/grupo<\/a>$/);
  assert.equal(A.contactHtml('<img src=x> @huerta'), '&lt;img src=x&gt; @huerta');
  assert.equal(A.contactHtml('javascript:alert(1)'), 'javascript:alert(1)');
});

test('el archivo de calendario lleva la hora de Canarias, en invierno y en verano', () => {
  const out = (d) => ics({ ...base, starts_on: d, ends_on: d, starts_at: '10:00:00', ends_at: '12:00:00' }, A);
  assert.match(out('2027-02-01'), /DTSTART:20270201T100000Z\r\nDTEND:20270201T120000Z/);
  assert.match(out('2027-07-01'), /DTSTART:20270701T090000Z\r\nDTEND:20270701T110000Z/);
  assert.match(out('2027-07-01'), /SUMMARY:Taller\\; de semillas\\, 1\r\n/);
  assert.ok(out('2027-07-01').split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.match(ics({ ...base, starts_on: '2027-02-03', ends_on: '2027-02-04' }, A), /DTSTART;VALUE=DATE:20270203\r\nDTEND;VALUE=DATE:20270205/);
});

test('sin fecha de fin', () => {
  const y = Number(A.today().slice(0, 4)) + 1;
  const a = { ...base, starts_on: `${y}-01-01`, ends_on: '9999-12-31', open_ended: true, starts_at: null };
  assert.equal(A.when(a), `Desde el 1 de enero de ${y}`);
  assert.equal(A.several(a), false);
  assert.ok(A.lastDay({ ...a, ends_on: null }) > A.today());
  assert.match(ics(a, A), new RegExp(`DTSTART;VALUE=DATE:${y}0101\r\nDTEND;VALUE=DATE:${y}0102`));
});

test('la de quien no tiene ficha dice que la añadió el equipo', () => {
  const a = { ...base, starts_on: '2027-02-03', ends_on: '2027-02-03' };
  assert.equal(A.note(a), '');
  assert.doesNotMatch(ics(a, A), /Añadido/);
  assert.match(ics({ ...a, item_id: null }, A).replace(/\r\n /g, ''), /Organiza La Huerta.*Añadido por el equipo de Vivo/);
});

test('no se enlaza lo que lleva a la propia agenda o a la misma actividad', () => {
  const a = { ...base, old_paths: ['canarias/lanzarote/2027-01-30/taller'] };
  for (const url of ['https://e.org/agenda.html', 'https://www.e.org/agenda.html#actividad-7', 'https://e.org/agenda/', 'https://e.org/agenda/canarias/online/',
    `https://e.org/agenda/${a.path}/`, `https://e.org/agenda/${a.old_paths[0]}`]) assert.equal(A.outside(a, url), '', url);
  for (const url of ['https://e.org/', 'https://e.org/blog.html', 'https://otra.org/agenda.html', 'https://e.org/agenda/canarias/lanzarote/2027-02-01/otra/']) assert.equal(A.outside(a, url), url);
  assert.equal(A.outside(a, null), '');
  assert.match(ics({ ...a, mode: 'online', url: 'https://e.org/agenda.html', starts_on: '2027-02-03', ends_on: '2027-02-03' }, A), /LOCATION:Online/);
});

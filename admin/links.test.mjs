// node --test admin/links.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { linkProblem, linkProblems, plainNumber } from './links.js';

const social = (key, v) => linkProblem({ key, type: 'social' }, v);
const phone = (v) => linkProblem({ key: 'phone', type: 'phone' }, v);
const web = (v) => linkProblem({ key: 'url', type: 'url' }, v);

test('los números largos del Excel quedan enteros', () => {
  assert.equal(plainNumber('6.12345678E8'), '612345678');
  assert.equal(plainNumber('3.4612345678E10'), '34612345678');
  assert.equal(plainNumber('6.1234567E+8'), '612345670');
  for (const v of ['612345678', '2017', '46132.5', '', 'E8', '+34 612 345 678']) assert.equal(plainNumber(v), v);
});

test('teléfonos', () => {
  for (const v of ['', null, '612345678', '+34612345678', '+34 612 34 56 78', '922-123-456']) assert.equal(phone(v), '');
  for (const v of ['612345678 / 687654321', '612345678 687654321', '612', 'por correo']) assert.ok(phone(v), v);
  assert.match(phone('6.12345678E8'), /612345678/);
});

test('webs', () => {
  for (const v of ['https://ejemplo.org', 'www.ejemplo.org', 'ejemplo.eu/quien']) assert.equal(web(v), '');
  for (const v of ['@usuario', 'Instagram @usuario', 'Tengo los vídeos en Instagram']) assert.ok(web(v), v);
});

test('redes', () => {
  assert.equal(social('instagram', '@usuario.x'), '');
  assert.equal(social('facebook', 'https://www.facebook.com/p/Nombre-61/'), '');
  assert.equal(social('mastodon', 'https://mastodon.art/@usuario'), '');
  assert.equal(social('whatsapp', '+34 612 345 678'), '');
  assert.equal(social('whatsapp', 'https://chat.whatsapp.com/abc'), '');
  assert.match(social('whatsapp', '6.12345678E8'), /612345678/);
  assert.match(social('whatsapp', '612 345 678'), /\+34/);
  for (const [k, v] of [['whatsapp', '@usuario'], ['facebook', 'Nombre Apellido'], ['youtube', '@Canción'], ['mastodon', '@a@b.org']]) assert.ok(social(k, v), v);
  assert.deepEqual(linkProblems([{ key: 'x', label: 'X', type: 'social' }, { key: 'tags', type: 'tags' }], { x: 'a b', tags: 'a b' }).map((p) => p.label), ['X']);
});

// El aviso y el mapa tienen que estar de acuerdo.
test('mismo criterio que el mapa', async () => {
  const src = await readFile(new URL('../map/map.js', import.meta.url), 'utf8');
  const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
  const code = cut('const safeUrl', 'const imageUrl') + cut('const SOCIAL_BASE', '// ---------- Valor de un campo');
  const { safeUrl, socialUrl } = new Function(code + 'return { safeUrl, socialUrl };')();
  const values = ['@usuario', 'usuario', 'Nombre Apellido', '@Canción', 'www.ejemplo.org', 'https://ejemplo.org/a', '@a@b.org', 'x y.org', 'ejemplo.org/a b', '6.12345678E8', '+34 612 345 678', 'a.b'];
  for (const v of values) {
    assert.equal(!web(v), !!safeUrl(v), 'web: ' + v);
    for (const k of ['instagram', 'facebook', 'x', 'tiktok', 'github', 'threads', 'youtube', 'telegram', 'bsky', 'linkedin', 'mastodon', 'pixelfed', 'whatsapp']) {
      assert.equal(!social(k, v), !!socialUrl(k, v), `${k}: ${v}`);
    }
  }
});

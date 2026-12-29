// node --test scripts/sitio/sitio.test.mjs
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { vaEnMenu } from './agenda.mjs';
import { montar } from './montar.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const leer = (f) => readFile(path.join(RAIZ, f), 'utf8');
const piezas = {};
for (const f of await readdir(path.join(RAIZ, 'sitio'))) {
  if (f.endsWith('.html')) piezas[f.slice(0, -5)] = await leer(`sitio/${f}`);
}

const CON_PIE = {
  '/': 'web/index.html', '/agenda.html': 'web/agenda.html', '/blog.html': 'web/blog.html',
  '/aviso-legal.html': 'web/aviso-legal.html', '/privacidad.html': 'web/privacidad.html', '/cookies.html': 'web/cookies.html',
  '/inscripcion/': 'inscripcion/index.html', '/mi-ficha/': 'mi-ficha/index.html', '/boletin/': 'boletin/index.html',
  '/404.html': '404.html'
};

for (const [url, archivo] of Object.entries(CON_PIE)) {
  test(`${url} lleva menú, contacto y estilos comunes`, async () => {
    const html = montar(await leer(archivo), piezas, url, true);
    assert.doesNotMatch(html, /<!-- sitio:|data-sin-pie/);
    assert.equal(html.match(/id="main-nav"/g).length, 1);
    assert.equal(html.match(/id="contacto"/g).length, 1);
    assert.match(html, /rel="me noopener noreferrer">Mastodon/);
    assert.doesNotMatch(html, /instagram\.com|youtube\.com|threads\.com|\/\/x\.com|whatsapp\.com|pixelfed\.art/);
    assert.match(html, /sitio\/sitio\.css/);
    assert.match(html, /footer-credit.*\/sitio\/gofio-design\.png.*Gofio Design/);
    assert.match(html, /href="#contacto">Contacto/);
    assert.match(html, /href="\/?#participar">Participar/);
    if (piezas.menu.includes(`href="${url}"`)) assert.match(html, new RegExp(`href="${url}" aria-current="page"`));
  });
}

test('el mapa lleva el menú, con contacto y privacidad, y no lleva pie', async () => {
  const html = montar(await leer('map/index.html'), piezas, '/map/');
  assert.doesNotMatch(html, /site-footer|<!-- sitio:|data-sin-pie/);
  assert.match(html, /id="mv-add"[^>]*href="\.\.\/inscripcion\/"/);
  assert.match(html, /href="\/map\/" aria-current="page"/);
  assert.match(html, /href="\/#contacto">Contacto/);
  assert.match(html, /href="\/privacidad\.html">Privacidad/);
});

test('en la portada, los enlaces a sus secciones no recargan la página', async () => {
  const html = montar(await leer('web/index.html'), piezas, '/');
  assert.match(html, /href="#que-es">Qué es/);
  const participar = html.match(/id="participar"[\s\S]*?<\/section>/)[0];
  for (const url of ['/inscripcion/', '/mi-ficha/', '/boletin/']) assert.ok(participar.includes(`href="${url}"`), url);
});

test('la agenda solo se enlaza cuando tiene actividades', async () => {
  const paginas = [['web/index.html', '/'], ['map/index.html', '/map/'], ['web/agenda.html', '/agenda.html']];
  for (const [archivo, url] of paginas) {
    const html = await leer(archivo);
    assert.doesNotMatch(montar(html, piezas, url), /href="\/agenda\.html"|<!-- sitio:/, archivo);
    const con = montar(html, piezas, url, true);
    assert.match(con, /<a href="\/agenda\.html"( aria-current="page")?>Agenda/, archivo);
    assert.doesNotMatch(con, /<!-- sitio:/, archivo);
  }
  const agenda = await leer('web/agenda.html');
  assert.match(montar(agenda, piezas, '/agenda.html'), /noindex/);
  assert.doesNotMatch(montar(agenda, piezas, '/agenda.html', true), /noindex/);
});

test('la agenda entra en el menú con tres publicadas y alguna por venir', () => {
  assert.equal(vaEnMenu(['2027-01-01', '2027-02-01'], '2027-01-15', 3), false);
  assert.equal(vaEnMenu(['2026-12-01', '2027-01-01', '2027-02-01'], '2027-01-15', 3), true);
  assert.equal(vaEnMenu(['2026-12-01', '2027-01-01', '2027-01-02'], '2027-01-15', 3), false);
});

test('una pieza que no existe detiene la publicación', () => {
  assert.throws(() => montar('<!-- sitio:nada -->', piezas, '/x/'), /no existe/);
});

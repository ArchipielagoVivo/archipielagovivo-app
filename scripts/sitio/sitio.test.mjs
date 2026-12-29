// node --test scripts/sitio/sitio.test.mjs
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { montar } from './montar.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const leer = (f) => readFile(path.join(RAIZ, f), 'utf8');
const piezas = {};
for (const f of await readdir(path.join(RAIZ, 'sitio'))) {
  if (f.endsWith('.html')) piezas[f.slice(0, -5)] = await leer(`sitio/${f}`);
}

const CON_PIE = {
  '/': 'web/index.html', '/blog.html': 'web/blog.html',
  '/aviso-legal.html': 'web/aviso-legal.html', '/privacidad.html': 'web/privacidad.html', '/cookies.html': 'web/cookies.html',
  '/inscripcion/': 'inscripcion/index.html', '/mi-ficha/': 'mi-ficha/index.html', '/boletin/': 'boletin/index.html',
  '/404.html': '404.html'
};

for (const [url, archivo] of Object.entries(CON_PIE)) {
  test(`${url} lleva menú, contacto y estilos comunes`, async () => {
    const html = montar(await leer(archivo), piezas, url);
    assert.doesNotMatch(html, /<!-- sitio:|data-sin-pie/);
    assert.equal(html.match(/id="main-nav"/g).length, 1);
    assert.equal(html.match(/id="contacto"/g).length, 1);
    assert.match(html, /rel="me noopener noreferrer">Mastodon/);
    assert.doesNotMatch(html, /instagram\.com|youtube\.com|threads\.com|\/\/x\.com|whatsapp\.com|pixelfed\.art/);
    assert.match(html, /sitio\/sitio\.css/);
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

test('la agenda, retirada, no se enlaza y su dirección lleva a la portada', async () => {
  const portada = montar(await leer('web/index.html'), piezas, '/');
  assert.doesNotMatch(portada + montar(await leer('map/index.html'), piezas, '/map/'), /agenda/i);
  assert.match(await leer('web/agenda.html'), /noindex[\s\S]*location\.replace\("\/"\)/);
});

test('una pieza que no existe detiene la publicación', () => {
  assert.throws(() => montar('<!-- sitio:nada -->', piezas, '/x/'), /no existe/);
});

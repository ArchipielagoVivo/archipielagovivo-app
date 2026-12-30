import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { necesarias, prepararFotos } from './fotos.mjs';
import { huella } from './generar.mjs';

// Hace de Supabase (/o/…) y de la web publicada (/fotos/…).
const originales = new Map();
let publicada = null, pedidas = [], servidor, raiz, trabajo;

before(async () => {
  trabajo = await mkdtemp(path.join(os.tmpdir(), 'fotos-'));
  servidor = createServer(async (req, res) => {
    const ruta = new URL(req.url, 'http://x').pathname;
    if (ruta.startsWith('/fotos/')) {
      const f = publicada && await readFile(path.join(publicada, ruta)).catch(() => null);
      res.writeHead(f ? 200 : 404, { 'content-type': ruta.endsWith('.webp') ? 'image/webp' : 'application/json' });
      return res.end(f ?? '');
    }
    const o = originales.get(ruta.slice(3));
    if (!o || o.estado) { res.writeHead(o?.estado ?? 404); return res.end(); }
    const igual = req.headers['if-none-match'] === o.etag;
    pedidas.push([ruta.slice(3), igual ? 304 : 200]);
    res.writeHead(igual ? 304 : 200, { 'content-type': 'image/png', etag: o.etag });
    res.end(igual ? undefined : o.bytes);
  }).listen(0);
  await new Promise((r) => servidor.once('listening', r));
  raiz = `http://127.0.0.1:${servidor.address().port}`;
});
after(async () => { servidor.close(); await rm(trabajo, { recursive: true, force: true }); });

// Sin navegador: la copia es la propia imagen con el lado detrás.
const pagina = { evaluate: async (_, { src, lados }) => Object.fromEntries(
  lados.map((l) => [l, Buffer.from(Buffer.from(src.split(',')[1], 'base64') + `@${l}`).toString('base64')])) };

let n = 0;
async function publicar(datos) {
  pedidas = [];
  const salida = path.join(trabajo, String(++n));
  const r = await prepararFotos({ salida, pagina, datos, urlImagen: (i) => `${raiz}/o/${i}`, base: `${raiz}/fotos/` });
  publicada = salida;
  return { ...r, indice: JSON.parse(await readFile(path.join(salida, 'fotos/indice.json'), 'utf8')), archivos: await readdir(path.join(salida, 'fotos')) };
}
const poner = (img, texto) => originales.set(img, { bytes: Buffer.from(texto), etag: `"${texto}"` });

test('las que no están verificadas también llevan copia', () => {
  assert.deepEqual([...necesarias({ fichas: [], otras: [{ id: 'X', img: 'c' }] })].map(([k, v]) => [k, [...v]]), [['c', [160, 640]]]);
  const h = (otras) => huella({ tipos: {}, fichas: [], otras }, 'v', '2026-12-28');
  assert.notEqual(h([{ id: 'X', img: 'c' }]), h([]));
});

test('las fichas llevan miniatura y copia mediana; los carteles, mediana y grande', () => {
  const m = necesarias({ fichas: [{ img: 'a' }, { img: null }], actividades: [{ img: 'b' }, { img: 'a' }] });
  assert.deepEqual([...m].map(([k, v]) => [k, [...v]]), [['a', [160, 640, 1200]], ['b', [640, 1200]]]);
});

test('lo que no cambia no se vuelve a bajar; lo cambiado y lo retirado, sí se nota', async () => {
  poner('a', 'uno'); poner('b', 'dos');
  const primera = await publicar({ fichas: [{ img: 'a' }, { img: 'b' }] });
  assert.equal(primera.resumen.bajadas, 2);
  assert.equal(primera.archivos.length, 5);

  const igual = await publicar({ fichas: [{ img: 'a' }, { img: 'b' }] });
  assert.deepEqual(pedidas.map((p) => p[1]), [304, 304]);
  assert.equal(igual.resumen.bajadas, 0);
  assert.deepEqual(igual.indice, primera.indice);
  assert.equal(igual.copia('a'), primera.copia('a'));

  // Otra imagen con la misma dirección, y una ficha retirada.
  poner('a', 'tres');
  const cambiada = await publicar({ fichas: [{ img: 'a' }] });
  assert.notEqual(cambiada.indice.a[0], primera.indice.a[0]);
  assert.deepEqual(Object.keys(cambiada.indice), ['a']);
  assert.equal(cambiada.archivos.length, 3);
});

test('si falta una copia publicada, se baja la original', async () => {
  await publicar({ fichas: [{ img: 'a' }] });
  const r = await publicar({ fichas: [{ img: 'a' }], actividades: [{ img: 'a' }] });
  assert.equal(r.resumen.bajadas, 1);
  assert.equal(r.archivos.length, 4);
});

test('con el cupo agotado se deja la copia anterior; si la imagen se borró, no', async () => {
  await publicar({ fichas: [{ img: 'a' }] });
  originales.set('a', { estado: 402 });
  assert.ok((await publicar({ fichas: [{ img: 'a' }] })).copia('a'));
  originales.delete('a');
  const r = await publicar({ fichas: [{ img: 'a' }] });
  assert.equal(r.copia('a'), null);
  assert.deepEqual(r.archivos, ['indice.json']);
});

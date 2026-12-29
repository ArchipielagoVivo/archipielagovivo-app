/**
 * ARCHIPIÉLAGO VIVO · Páginas para compartir cada ficha.
 *
 * Por cada ficha verificada y publicada escribe
 *   ficha/<ID>/index.html    etiquetas Open Graph; a quien la abre lo lleva al mapa
 *   ficha/<ID>/tarjeta.jpg   imagen de 1200 × 630
 * y ficha/estado.json, con la huella de lo que se ha dibujado.
 *
 * Se parte siempre de cero y solo de la vista public_items con la clave
 * pública: lo que se retira, se oculta o se marca como privado no llega aquí,
 * y su página y su imagen dejan de existir en la siguiente publicación.
 *
 *   node generar.mjs --salida ../../_site
 *   node generar.mjs --comprobar        dice si lo publicado está al día
 *   --datos fichas.json                 usa { types, items } de un archivo
 */
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { agendaActiva } from '../sitio/agenda.mjs';
import { ALTO, ANCHO, ajustar, esc, lugar, tarjetaHtml } from './tarjeta.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const MAX_IMAGEN = 12 * 1024 * 1024;

export async function leerConfig() {
  const window = {};
  vm.runInNewContext(await readFile(path.join(RAIZ, 'config/site.js'), 'utf8'), { window });
  return window.MAPA_CONFIG;
}

const conBarra = (u) => u.replace(/\/*$/, '/');

/* ---------- Datos ---------- */

async function leerRest(cfg, ruta) {
  const filas = [];
  const paso = 1000;                    // tope por respuesta de Supabase
  for (;;) {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/${ruta}&limit=${paso}&offset=${filas.length}`, {
      headers: { apikey: cfg.supabaseAnonKey }, signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) throw new Error(`Supabase ${res.status} al leer ${ruta.split('?')[0]}`);
    const pagina = await res.json();
    filas.push(...pagina);
    if (pagina.length < paso) return filas;
  }
}

async function leerDatos(cfg, archivo) {
  const { types, items } = archivo
    ? JSON.parse(await readFile(archivo, 'utf8'))
    : {
        types: await leerRest(cfg, 'item_types?select=slug,label&visibility=eq.public&order=slug'),
        items: await leerRest(cfg, 'public_items?select=*&verification_status=eq.verified&order=id')
      };
  return {
    tipos: Object.fromEntries(types.map((t) => [t.slug, t.label])),
    fichas: items.filter((f) => f.verification_status === 'verified' && /^[A-Z0-9-]{4,32}$/.test(f.id))
  };
}

// La fecha entra en la huella para rehacerlo todo una vez al día: así se
// recupera una foto que falló al descargarse o que cambió sin cambiar de dirección.
export function huella({ tipos, fichas }, version, dia = new Date().toISOString().slice(0, 10)) {
  const datos = fichas.map((f) => [f.id, f.type, f.name, f.img, f.layer, f.location_level, f.lat, f.lon,
    f.area, f.locality, f.data, f.content_updated_at]);
  return createHash('sha256').update(JSON.stringify([version, dia, tipos, datos])).digest('hex').slice(0, 24);
}

/* ---------- Imagen ---------- */

const dataUri = (tipo, buf) => `data:${tipo};base64,${Buffer.from(buf).toString('base64')}`;

export function urlImagen(img, cfg) {
  if (!img) return null;
  if (/^https?:\/\//i.test(img)) return img;
  return `${cfg.supabaseUrl}/storage/v1/object/public/${cfg.imagesBucket || 'item-images'}/` +
    String(img).split('/').map(encodeURIComponent).join('/');
}

async function descargar(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const tipo = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !/^image\/[\w.+-]+$/.test(tipo)) throw new Error(`${res.status} ${tipo}`);
    if (Number(res.headers.get('content-length')) > MAX_IMAGEN) throw new Error('pesa demasiado');
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_IMAGEN) throw new Error('pesa demasiado');
    return dataUri(tipo, buf);
  } catch (e) {
    return { error: e.message };
  }
}

/* ---------- Página ---------- */

const recortar = (texto, max) => {
  const t = String(texto ?? '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, '') + '…';
};

export function paginaHtml(ficha, { cfg, tipo, imagen }) {
  const base = conBarra(cfg.shareUrl);
  const url = `${base}${ficha.id}/`;
  const mapa = `${conBarra(cfg.mapUrl)}?item=${encodeURIComponent(ficha.id)}`;
  const titulo = `${ficha.name} · ${cfg.name}`;
  const resumen = recortar(ficha.data?.mission || ficha.data?.description, 200)
    || `${tipo ? tipo + ' en ' : ''}${lugar(ficha)}. Conoce su ficha en el mapa de ${cfg.name}.`;
  const alt = `${ficha.name}, en ${lugar(ficha)}, en el mapa de ${cfg.name}`;
  // ficha-version permite saber si esta página es de la última versión de la ficha.
  return `<!doctype html>
<html lang="es" prefix="og: https://ogp.me/ns#">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(resumen)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(cfg.name)}">
<meta property="og:locale" content="es_ES">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${esc(ficha.name)}">
<meta property="og:description" content="${esc(resumen)}">
<meta property="og:image" content="${esc(imagen)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="${ANCHO}">
<meta property="og:image:height" content="${ALTO}">
<meta property="og:image:alt" content="${esc(alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="ficha-version" content="${esc(ficha.content_updated_at ?? '')}">
<style>
body { margin: 0; padding: 1.5rem 1rem; font-family: system-ui, sans-serif; line-height: 1.5; color: #222; }
main { max-width: 600px; margin: auto; }
img { display: block; width: 100%; height: auto; border-radius: 8px; }
a { color: #0f5c6e; font-weight: 600; }
</style>
</head>
<body>
<main>
<img src="tarjeta.jpg" width="${ANCHO}" height="${ALTO}" alt="${esc(alt)}">
<h1>${esc(ficha.name)}</h1>
<p>${esc(resumen)}</p>
<p><a id="mapa" href="${esc(mapa)}">Ver la ficha en el mapa</a></p>
</main>
<script>location.replace(document.getElementById('mapa').href);</script>
</body>
</html>
`;
}

/* ---------- Generación ---------- */

export async function generar({ salida, cfg, datos, version = '' }) {
  // Aquí y no arriba: --comprobar se ejecuta sin instalar nada.
  const { chromium } = await import('playwright-core');
  const mundo = await import('./mundo.mjs');
  const carpeta = path.join(salida, 'ficha');
  await rm(carpeta, { recursive: true, force: true });
  await mkdir(carpeta, { recursive: true });

  const fuente = dataUri('font/woff2', await readFile(fileURLToPath(
    import.meta.resolve('@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2'))));
  const logo = dataUri('image/png', await readFile(path.join(RAIZ, 'icons/android-chrome-512x512.png')));

  const navegador = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  try {
    const pagina = await navegador.newPage({ viewport: { width: ANCHO, height: ALTO } });
    // Todo va incrustado: nada de lo que escriba una ficha puede pedir algo fuera.
    await pagina.route('**/*', (r) => r.abort());

    for (const ficha of datos.fichas) {
      const tipo = [].concat(ficha.data?.format ?? [])[0] || datos.tipos[ficha.type] || '';
      let imagen = await descargar(urlImagen(ficha.img, cfg));
      if (imagen?.error) {
        console.warn(`${ficha.id}: sin su imagen (${imagen.error})`);
        imagen = null;
      }
      const pintar = async (img) => {
        await pagina.setContent(tarjetaHtml(ficha, { tipo, imagen: img, logo, fuente, zones: cfg.map?.zones, mundo }), { waitUntil: 'load' });
        await pagina.evaluate(() => document.fonts.ready);
        return pagina.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
      };
      if (!await pintar(imagen)) {
        console.warn(`${ficha.id}: su imagen no se puede leer`);
        await pintar(null);
      }
      await pagina.evaluate(ajustar);
      const jpg = await pagina.screenshot({ type: 'jpeg', quality: 86 });

      const dir = path.join(carpeta, ficha.id);
      await mkdir(dir);
      await writeFile(path.join(dir, 'tarjeta.jpg'), jpg);
      // La marca de versión hace que las redes pidan la imagen nueva cuando cambia.
      const v = createHash('sha256').update(jpg).digest('hex').slice(0, 10);
      await writeFile(path.join(dir, 'index.html'), paginaHtml(ficha, {
        cfg, tipo, imagen: `${conBarra(cfg.shareUrl)}${ficha.id}/tarjeta.jpg?v=${v}`
      }));
    }
  } finally {
    await navegador.close();
  }
  await writeFile(path.join(carpeta, 'estado.json'), JSON.stringify({ huella: huella(datos, version) }) + '\n');
  return datos.fichas.length;
}

/* ---------- Línea de órdenes ---------- */

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opcion = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const cfg = await leerConfig();
  // También se publica cuando la agenda entra en el menú o sale de él.
  const version = (process.env.GITHUB_SHA ?? '') + (!opcion('--datos') && await agendaActiva(cfg) ? '+agenda' : '');
  const datos = await leerDatos(cfg, opcion('--datos'));

  if (process.argv.includes('--comprobar')) {
    const publicado = await fetch(`${conBarra(cfg.shareUrl)}estado.json?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const cambios = publicado?.huella !== huella(datos, version);
    console.log(cambios ? 'Hay cambios por publicar.' : 'Todo está al día.');
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `cambios=${cambios}\n`);
  } else {
    const n = await generar({ salida: path.resolve(opcion('--salida') ?? path.join(RAIZ, '_site')), cfg, datos, version });
    console.log(`${n} fichas preparadas para compartir.`);
  }
}

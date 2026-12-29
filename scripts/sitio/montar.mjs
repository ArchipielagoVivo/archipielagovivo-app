/**
 * ARCHIPIÉLAGO VIVO · Pone la cabecera, el menú y el pie en cada página.
 *
 * Las páginas llevan <!-- sitio:cabecera --> y <!-- sitio:pie -->; aquí se
 * cambian por sitio/cabecera.html y sitio/pie.html. El mapa, que tiene su
 * propia cabecera y no lleva pie, usa <!-- sitio:marca --> y <!-- sitio:menu -->.
 * Se hace al publicar, y no en el navegador, para que los enlaces estén en el
 * HTML: se ven sin JavaScript y Mastodon puede verificar la web.
 *
 * Los enlaces con data-agenda quedan ocultos si no hay actividades publicadas
 * (agenda.mjs); sitio/menu.js los enseña en cuanto haya una, sin esperar a la
 * siguiente publicación. Lo que va entre <!-- sitio:sin-agenda --> y
 * <!-- sitio:fin --> solo sale cuando no hay actividades.
 *
 *   node scripts/sitio/montar.mjs _site
 *   node scripts/sitio/montar.mjs _site --agenda si     sin preguntar a la base de datos (si | no)
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerConfig } from '../fichas/generar.mjs';
import { agendaActiva } from './agenda.mjs';

const MARCA = /<!-- sitio:([\w-]+) -->/g;
const SIN_AGENDA = /[ \t]*<!-- sitio:sin-agenda -->\n([\s\S]*?)[ \t]*<!-- sitio:fin -->\n/g;

// `url` es la dirección de la página en la web: /map/, /blog.html…
export function montar(html, piezas, url, agenda = false) {
  const conPie = html.includes('<!-- sitio:pie -->');
  const poner = (texto) => texto.replace(SIN_AGENDA, (_, dentro) => (agenda ? '' : dentro)).replace(MARCA, (_, nombre) => {
    if (!(nombre in piezas)) throw new Error(`${url}: no existe sitio/${nombre}.html`);
    return adaptar(poner(piezas[nombre].trimEnd()), url, conPie);
  });
  return poner(html).replaceAll(' data-agenda>', agenda ? '>' : ' data-agenda hidden>');
}

function adaptar(html, url, conPie) {
  // Las líneas data-sin-pie solo hacen falta donde no hay pie.
  html = conPie ? html.replace(/^.*\sdata-sin-pie.*\n/gm, '') : html.replaceAll(' data-sin-pie', '');
  if (conPie) html = html.replaceAll('href="/#contacto"', 'href="#contacto"');
  if (url === '/') html = html.replaceAll('href="/#', 'href="#');
  // Marca la página actual en el menú y en el pie, no en el logo.
  return html.replaceAll(new RegExp(`(<a (?:class="nav-cta" )?)href="${url.replaceAll('.', '\\.')}"(?! aria-)`, 'g'),
    `$1href="${url}" aria-current="page"`);
}

// Añade a cada estilo y programa propio una huella de su contenido (?v=…), para
// que nadie vea una página nueva con los estilos viejos que guardó su navegador.
async function conHuella(html, sitio, archivo) {
  const locales = [...html.matchAll(/(?:href|src)="([^":?#]+\.(?:css|js))"/g)].map((m) => m[1]);
  for (const ruta of new Set(locales)) {
    const destino = ruta.startsWith('/') ? path.join(sitio, ruta) : path.resolve(path.dirname(archivo), ruta);
    const datos = await readFile(destino).catch(() => null);
    if (!datos) continue;
    const v = createHash('sha256').update(datos).digest('hex').slice(0, 8);
    html = html.replaceAll(`="${ruta}"`, `="${ruta}?v=${v}"`);
  }
  return html;
}

export async function montarSitio(sitio, agenda = false) {
  const carpeta = path.join(sitio, 'sitio');
  const piezas = {};
  for (const f of (await readdir(carpeta)).filter((n) => n.endsWith('.html'))) {
    piezas[f.slice(0, -5)] = await readFile(path.join(carpeta, f), 'utf8');
    await rm(path.join(carpeta, f));
  }
  let n = 0;
  for (const f of await readdir(sitio, { recursive: true })) {
    if (!f.endsWith('.html') || f.includes('node_modules')) continue;
    const archivo = path.join(sitio, f);
    const html = await readFile(archivo, 'utf8');
    const url = '/' + f.split(path.sep).join('/').replace(/(^|\/)index\.html$/, '$1');
    const listo = montar(html, piezas, url, agenda);
    if (listo === html) continue;
    await writeFile(archivo, await conHuella(listo, sitio, archivo));
    n++;
  }
  return n;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Falta la carpeta: node scripts/sitio/montar.mjs _site');
  const i = process.argv.indexOf('--agenda');
  const agenda = i > 0 ? process.argv[i + 1] === 'si' : await agendaActiva(await leerConfig());
  console.log(`${await montarSitio(process.argv[2], agenda)} páginas con la cabecera y el pie comunes. Agenda en el menú: ${agenda ? 'sí' : 'no'}.`);
}

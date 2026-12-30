/**
 * ARCHIPIÉLAGO VIVO · Copias ligeras de las imágenes de las fichas y la agenda.
 *
 * El mapa y la agenda usan estas copias, servidas por GitHub Pages, y no las
 * de Supabase, que tiene un límite de descargas al mes (sitio/fotos.js):
 *   fotos/<huella>-160.webp     marcadores y listado del mapa
 *   fotos/<huella>-640.webp     ficha del mapa y lista de la agenda
 *   fotos/<huella>-1200.webp    cartel ampliado de la agenda
 * fotos/indice.json dice qué copia es la de cada imagen:
 *   { "<img de la ficha>": ["<huella>", "<etag de la original>", <peso de la original>] }
 *
 * Solo entra lo que está en las vistas públicas: al retirar una ficha o su
 * imagen, la copia desaparece en la siguiente publicación. Lo que no ha
 * cambiado no se vuelve a bajar de Supabase: se pregunta con su ETag y, si la
 * respuesta es 304, se toma la copia que ya está publicada.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const FICHA = [160, 640];
const CARTEL = [640, 1200];
// Va al principio de la huella. Cambiarla rehace todas las copias.
const VERSION = 'a';
const MAX_IMAGEN = 12 * 1024 * 1024;
const A_LA_VEZ = 6;

export const dataUri = (tipo, buf) => `data:${tipo};base64,${Buffer.from(buf).toString('base64')}`;

/** Qué imágenes hacen falta y en qué anchos: Map img → Set de lados. */
export function necesarias({ fichas, otras = [], actividades = [] }) {
  const m = new Map();
  const poner = (img, lados) => {
    if (!img) return;
    if (!m.has(img)) m.set(img, new Set());
    for (const l of lados) m.get(img).add(l);
  };
  for (const f of [...fichas, ...otras]) poner(f.img, FICHA);
  for (const a of actividades) poner(a.img, CARTEL);
  return m;
}

async function pedir(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (res.status === 304) return { igual: true };
  const tipo = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!res.ok || !/^image\/[\w.+-]+$/.test(tipo)) {
    // Con el cupo agotado (402, 429) o un fallo suyo, la imagen sigue existiendo.
    throw Object.assign(new Error(`${res.status} ${tipo}`), { pasajero: res.status >= 500 || [402, 408, 429].includes(res.status) });
  }
  if (Number(res.headers.get('content-length')) > MAX_IMAGEN) throw new Error('pesa demasiado');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > MAX_IMAGEN) throw new Error('pesa demasiado');
  return { tipo, buf, etag: res.headers.get('etag') };
}

// Las copias ya publicadas de una imagen, o null si falta alguna.
async function publicadas(base, huella, lados) {
  try {
    const copias = {};
    for (const l of lados) {
      const { tipo, buf } = await pedir(`${base}${huella}-${l}.webp`);
      if (tipo !== 'image/webp') return null;
      copias[l] = buf;
    }
    return copias;
  } catch { return null; }
}

// Se ejecuta en el navegador: reduce la imagen, sin agrandarla nunca. De paso
// se quitan los datos que traiga la foto, como el lugar donde se hizo.
async function reducir({ src, lados }) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !h) throw new Error('sin medidas');
  const salida = {};
  for (const lado of lados) {
    const escala = Math.min(1, lado / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * escala));
    c.height = Math.max(1, Math.round(h * escala));
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/webp', 0.82);
    if (!url.startsWith('data:image/webp')) throw new Error('este navegador no escribe WebP');
    salida[lado] = url.split(',')[1];
  }
  return salida;
}

/**
 * Escribe fotos/ en `salida`.
 * @param pagina     página de Playwright en blanco, para reducir las imágenes
 * @param urlImagen  img de la ficha → dirección de la original
 * @param base       dirección pública de fotos/, con lo ya publicado; sin ella se rehace todo
 * @returns { copia(img) → data: URI de la copia más grande, o null; resumen }
 */
export async function prepararFotos({ salida, pagina, datos, urlImagen, base }) {
  const carpeta = path.join(salida, 'fotos');
  await mkdir(carpeta, { recursive: true });
  const anterior = base ? await fetch(`${base}indice.json?t=${Date.now()}`, { signal: AbortSignal.timeout(20000) })
    .then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : {};

  const indice = {};
  const grandes = new Map();
  const resumen = { imagenes: 0, bajadas: 0, bytesBajados: 0, originales: 0, copias: {} };

  const una = async ([img, conjunto]) => {
    const lados = [...conjunto].sort((a, b) => a - b);
    const url = urlImagen(img);
    const [huellaVieja, etagViejo, pesoViejo] = anterior[img]?.[0]?.startsWith(VERSION) ? anterior[img] : [];
    const reusar = async () => {
      const copias = huellaVieja && await publicadas(base, huellaVieja, lados);
      return copias && { huella: huellaVieja, etag: etagViejo, peso: pesoViejo, copias };
    };
    let foto = null;
    try {
      let r = await pedir(url, etagViejo ? { 'If-None-Match': etagViejo } : {});
      if (r.igual) {
        foto = await reusar();
        if (!foto) r = await pedir(url);
      }
      if (!foto) {
        resumen.bajadas++;
        resumen.bytesBajados += r.buf.length;
        const hechas = await pagina.evaluate(reducir, { src: dataUri(r.tipo, r.buf), lados });
        foto = {
          huella: VERSION + createHash('sha256').update(r.buf).digest('hex').slice(0, 16),
          etag: r.etag, peso: r.buf.length,
          copias: Object.fromEntries(lados.map((l) => [l, Buffer.from(hechas[l], 'base64')]))
        };
      }
    } catch (e) {
      // Un fallo de red o de Supabase no deja la ficha sin su imagen.
      const pasajero = e.pasajero || e.name === 'TimeoutError' || e instanceof TypeError;
      foto = pasajero ? await reusar() : null;
      console.warn(`${img}: ${foto ? 'se deja la copia anterior' : 'sin copia'} (${String(e.message).split('\n')[0]})`);
      if (!foto) return;
    }
    for (const l of lados) {
      await writeFile(path.join(carpeta, `${foto.huella}-${l}.webp`), foto.copias[l]);
      resumen.copias[l] = (resumen.copias[l] ?? 0) + foto.copias[l].length;
    }
    indice[img] = [foto.huella, foto.etag ?? null, foto.peso];
    grandes.set(img, dataUri('image/webp', foto.copias[lados.at(-1)]));
    resumen.imagenes++;
    resumen.originales += foto.peso;
  };

  const cola = [...necesarias(datos)];
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    while (cola.length) await una(cola.shift());
  }));
  await writeFile(path.join(carpeta, 'indice.json'), JSON.stringify(indice) + '\n');
  return { copia: (img) => grandes.get(img) ?? null, resumen };
}

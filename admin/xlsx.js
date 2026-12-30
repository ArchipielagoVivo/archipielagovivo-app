/*
 * ARCHIPIÉLAGO VIVO · PANEL · LEER UN .XLSX
 * Lee el archivo en el navegador, sin enviarlo a ningún sitio. Devuelve
 * { hoja: [ [celda, …], … ] } con todo como texto; las fechas quedan como
 * el número de serie de la hoja (ver sheetDate en import-map.js).
 */
import { plainNumber } from './links.js';

async function unzip(buffer) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('El archivo no es un .xlsx');
  const files = new Map();
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const nameLength = view.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLength));
    files.set(name, { method: view.getUint16(p + 10, true), size: view.getUint32(p + 20, true), at: view.getUint32(p + 42, true) });
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return async (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.at + 30 + view.getUint16(f.at + 26, true) + view.getUint16(f.at + 28, true);
    const bytes = new Uint8Array(buffer, start, f.size);
    if (f.method === 0) return new TextDecoder().decode(bytes);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  };
}

const all = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
const richText = (node) => all(node, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');

const columnIndex = (ref) => {
  let n = 0;
  for (const c of ref.match(/^[A-Z]+/)[0]) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
};

export async function readXlsx(buffer) {
  const read = await unzip(buffer);
  const xml = async (name) => {
    const text = await read(name);
    return text === null ? null : new DOMParser().parseFromString(text, 'application/xml');
  };
  const book = await xml('xl/workbook.xml');
  const rels = await xml('xl/_rels/workbook.xml.rels');
  if (!book || !rels) throw new Error('El archivo no es una hoja de cálculo .xlsx');
  const target = new Map(all(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const strings = await xml('xl/sharedStrings.xml');
  const shared = strings ? all(strings, 'si').map(richText) : [];

  const sheets = {};
  for (const s of all(book, 'sheet')) {
    const id = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const path = String(target.get(id) || '');
    const doc = await xml(path.startsWith('/') ? path.slice(1) : 'xl/' + path);
    if (!doc) continue;
    sheets[s.getAttribute('name')] = all(doc, 'row').map((row) => {
      const cells = [];
      for (const c of all(row, 'c')) {
        const type = c.getAttribute('t');
        const raw = all(c, 'v')[0]?.textContent ?? '';
        const value = type === 's' ? shared[Number(raw)] ?? ''
          : type === 'inlineStr' ? richText(c)
          : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE')
          : type === 'e' ? '' : !type || type === 'n' ? plainNumber(raw) : raw;
        const ref = c.getAttribute('r');
        cells[ref ? columnIndex(ref) : cells.length] = value;
      }
      return Array.from(cells, (v) => v ?? '');
    });
  }
  return sheets;
}

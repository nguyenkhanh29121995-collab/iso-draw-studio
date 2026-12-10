/**
 * Editable PNG: the diagram is stored inside the image as PNG text chunks, like draw.io does.
 *  - `isodraw` (zTXt, zlib) — the full Iso Draw document as JSON
 *  - `mxfile`  (tEXt, URL-encoded) — draw.io XML, so diagrams.net can open the PNG too
 * Works in browsers and Node 18+ (CompressionStream / DecompressionStream).
 */

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
let CRC: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const latin1 = (s: string) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff);
const fromLatin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };

async function pipe(data: Uint8Array, t: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const out = await new Response(new Blob([data as BlobPart]).stream().pipeThrough(t)).arrayBuffer();
  return new Uint8Array(out);
}
const zlib = (d: Uint8Array) => pipe(d, new CompressionStream('deflate') as unknown as TransformStream<Uint8Array, Uint8Array>);
const unzlib = (d: Uint8Array) => pipe(d, new DecompressionStream('deflate') as unknown as TransformStream<Uint8Array, Uint8Array>);

export const isPng = (b: Uint8Array) => SIG.every((v, i) => b[i] === v);

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(latin1(type), 4); out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Insert text chunks right after IHDR (replacing chunks with the same keyword). */
export async function addTextChunks(png: Uint8Array, entries: { keyword: string; text: string; compress?: boolean }[]): Promise<Uint8Array> {
  if (!isPng(png)) throw new Error('Not a PNG');
  const keep = new Set(entries.map((e) => e.keyword));
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  let off = 8, inserted = false;
  while (off < png.length) {
    const dv = new DataView(png.buffer, png.byteOffset + off);
    const len = dv.getUint32(0), type = fromLatin1(png.subarray(off + 4, off + 8)), end = off + 12 + len;
    let drop = false;
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') { const d = png.subarray(off + 8, off + 8 + len); const z = d.indexOf(0); if (keep.has(fromLatin1(d.subarray(0, z)))) drop = true; }
    if (!drop) parts.push(png.subarray(off, end));
    if (type === 'IHDR' && !inserted) {
      inserted = true;
      for (const e of entries) {
        const key = latin1(e.keyword);
        if (e.compress) { const z = await zlib(new TextEncoder().encode(e.text)); const d = new Uint8Array(key.length + 2 + z.length); d.set(key); d[key.length] = 0; d[key.length + 1] = 0; d.set(z, key.length + 2); parts.push(chunk('zTXt', d)); }
        else { const t = latin1(e.text); const d = new Uint8Array(key.length + 1 + t.length); d.set(key); d[key.length] = 0; d.set(t, key.length + 1); parts.push(chunk('tEXt', d)); }
      }
    }
    off = end;
  }
  const total = parts.reduce((s, p) => s + p.length, 0), out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Read tEXt / zTXt chunks (keyword → text). zTXt payloads are UTF-8. */
export async function readTextChunks(png: Uint8Array): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!isPng(png)) return out;
  let off = 8;
  while (off + 12 <= png.length) {
    const dv = new DataView(png.buffer, png.byteOffset + off);
    const len = dv.getUint32(0), type = fromLatin1(png.subarray(off + 4, off + 8));
    if (off + 12 + len > png.length) break;
    const d = png.subarray(off + 8, off + 8 + len);
    if (type === 'tEXt') { const z = d.indexOf(0); out[fromLatin1(d.subarray(0, z))] = fromLatin1(d.subarray(z + 1)); }
    else if (type === 'zTXt') { const z = d.indexOf(0); try { out[fromLatin1(d.subarray(0, z))] = new TextDecoder().decode(await unzlib(d.subarray(z + 2))); } catch { /* corrupt chunk */ } }
    if (type === 'IEND') break;
    off += 12 + len;
  }
  return out;
}

/** Diagram data embedded in a PNG, if any: our JSON first, else draw.io XML. */
export async function diagramFromPng(png: Uint8Array): Promise<{ kind: 'isodraw' | 'drawio'; text: string } | null> {
  const t = await readTextChunks(png);
  if (t.isodraw) return { kind: 'isodraw', text: t.isodraw };
  if (t.mxfile) { let x = t.mxfile; try { x = decodeURIComponent(x); } catch { /* already plain */ } return { kind: 'drawio', text: x }; }
  return null;
}

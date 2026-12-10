/** Editor actions: importing text, files and pictures. */
import { t } from '../../i18n';
import { command, editDoc } from '../../core/history';
import { addAsset, duplicatePageData } from '../../core/ops';
import { checkIntegrity } from '../../core/schema';
import type { DiagramPage, Vec2 } from '../../core/types';
import { blobKeyOf } from '../../collab/blobs';
import { allowedNodes, notify, notifyReplaced, st } from './base';
import { addShape } from './shapes';
import { newPage } from './pages';

/* ---------------------------------------------------------------- import */

export async function importText(text: string, at?: Vec2, name?: string): Promise<number> {
  const { sniffText, fromMermaid, fromCsv } = await import('../../core/io/text-import');
  const kind = sniffText(text);
  let pages: DiagramPage[] = [];
  if (kind === 'json') {
    const { fromJson } = await import('../../core/io/export');
    const r = fromJson(text);
    if (r.warnings.length) { notify(r.warnings.length + ' issue(s) fixed while importing — see console'); console.warn(r.warnings); }
    // merge assets & pages into the current document
    st().run(command('Import', (doc) => editDoc(doc, (d) => { Object.assign(d.assets, r.doc.assets); })));
    pages = r.doc.pages;
  } else if (kind === 'drawio') pages = await (await import('../../core/io/drawio')).fromDrawioXml(text);
  else if (kind === 'mermaid') pages = [fromMermaid(text)];
  else if (kind === 'sequence') pages = [(await import('../../core/io/sequence-import')).fromMermaidSequence(text)];
  else if (kind === 'markdown') pages = [(await import('../../core/io/mindmap-import')).fromMarkdownMindmap(text, t('Mind map'))];
  // database schemas open as database pages: DBML code beside the canvas, two-way (SQL → DBML)
  else if (kind === 'dbml' || kind === 'sql' || kind === 'prisma' || kind === 'rails' || kind === 'jpa' || kind === 'laravel') { (await import('../dbml')).importDbmlPage(text, kind, name); return 1; }
  // NoSQL schemas and sample documents: database pages too (MongoDB, Cassandra, DynamoDB, Elasticsearch)
  else if (kind === 'mongo-docs' || kind === 'mongo-schema' || kind === 'mongoose' || kind === 'cql' || kind === 'dynamodb' || kind === 'elasticsearch') { (await import('../dbml')).importDbmlPage(text, kind, name); return 1; }
  else if (kind === 'csv') pages = [fromCsv(text)];
  // rarely used importers are loaded on demand (separate chunks)
  else if (kind === 'compose') pages = [(await import('../../core/io/infra-import')).fromCompose(text)];
  else if (kind === 'k8s') pages = [(await import('../../core/io/infra-import')).fromKubernetes(text)];
  else throw new Error('Unrecognised format. Supported: Iso Draw JSON, draw.io XML, Mermaid flowchart or sequence diagram, Markdown outline (mind map), CSV, SQL DDL, DBML, Prisma schema, Rails schema.rb, JPA entities (Java), Laravel migrations, MongoDB documents / $jsonSchema / Mongoose, Cassandra CQL, DynamoDB tables, Elasticsearch mappings, docker-compose YAML, Kubernetes manifests.');
  void at;
  if (name && pages.length === 1) pages[0].name = name;
  { const tally = { n: 0 }; pages = pages.map((p) => ({ ...p, nodes: allowedNodes(p.nodes, tally) })); if (tally.n) notifyReplaced(tally.n); }
  // fresh ids so a file can be imported twice (and never collides with existing pages/shapes)
  for (const p of pages) { const name = p.name; const fresh = duplicatePageData(p); fresh.name = name; newPage(fresh); }
  const errs = checkIntegrity({ ...st().doc });
  if (errs.length) console.warn('integrity', errs);
  return pages.length;
}

export async function importFile(file: File) {
  if (file.size > 20e6) throw new Error('File too large (20 MB max)');
  if (/^image\//.test(file.type)) return insertImage(file);
  if (/\.vsdx$/i.test(file.name)) {
    const { fromVsdx } = await import('../../core/io/visio');
    const pages = fromVsdx(new Uint8Array(await file.arrayBuffer()));
    for (const imported of pages) newPage(duplicatePageData(imported));
    notify(`Imported ${pages.length} Visio page(s) from ${file.name}`);
    return;
  }
  if (/\.gliffy$/i.test(file.name)) {
    const { fromGliffy } = await import('../../core/io/gliffy');
    const imported = fromGliffy(await file.text(), file.name.replace(/\.gliffy$/i, ''));
    newPage(duplicatePageData(imported));
    notify(`Imported Gliffy diagram from ${file.name}`);
    return;
  }
  const text = await file.text();
  const n = await importText(text, undefined, file.name.replace(/\.[^.]+$/, ''));
  notify(`Imported ${n} page(s) from ${file.name}`);
}

export async function insertImage(file: File, at?: Vec2) {
  // an editable PNG (ours or draw.io's) carries the diagram itself: import it instead of a picture
  if (file.type === 'image/png' && file.size < 40e6) {
    const png = new Uint8Array(await file.arrayBuffer());
    const embedded = await import('../../core/io/png').then((m) => m.diagramFromPng(png)).catch(() => null);
    if (embedded) { const n = await importText(embedded.text, at, file.name.replace(/\.png$/i, '')); notify(`Opened the diagram stored in ${file.name} (${n} page${n > 1 ? 's' : ''})`); return; }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Cannot read image')); img.src = url; });
  const k = Math.min(1, 1024 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
  const dataUrl = c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', .88);
  const hash = await sha1(dataUrl);
  const existing = Object.values(st().doc.assets).find((a) => a.hash === hash);
  const id = existing?.id ?? 'a-' + hash.slice(0, 12);
  // stored and synced by key from the start (the picture itself goes to the picture store once)
  const blob = existing ? null : await blobKeyOf(dataUrl);
  if (!existing) st().run(addAsset({ id, mime: file.type, dataUrl, hash, width: c.width, height: c.height, ...(blob ? { blob } : {}) }));
  const w = 200, h = Math.round((200 * c.height) / c.width);
  addShape('image', at, { assetId: id, text: { title: file.name.replace(/\.[^.]+$/, '').slice(0, 60) }, transform: { width: w, height: h } });
}
export async function sha1(s: string) {
  try { const b = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
  catch { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(16) + s.length.toString(16); }
}

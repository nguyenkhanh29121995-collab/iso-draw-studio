/** Where automatic backups go (Admin → Backup → Automatic backups): a folder under BACKUP_DIR on
 *  the server, or an S3-compatible bucket (AWS S3, MinIO, Ceph, Wasabi …) signed with AWS
 *  Signature V4 — no SDK needed. Both offer the same four calls.
 *  v1.23: files are written and read as streams — a folder gets `.partial` files renamed when
 *  complete; S3 gets one PUT for small files and a multipart upload (32 MB parts) for big ones. */
import { createHash, createHmac } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AppSettings } from './settings.js';

export interface BackupObject { name: string; size: number; at: number }
export interface Written { size: number; sha256: string }
export interface BackupTarget {
  readonly where: string;
  /** store a backup from a stream of bytes; it only appears under its name once complete */
  write(name: string, src: AsyncIterable<Buffer>): Promise<Written>;
  read(name: string): Promise<{ stream: AsyncIterable<Buffer>; size: number | null }>;
  list(): Promise<BackupObject[]>;
  remove(name: string): Promise<void>;
}
/** pass bytes through while hashing and counting them */
function tally(src: AsyncIterable<Buffer>) {
  const hash = createHash('sha256');
  const t: { size: number; digest: () => string; stream: AsyncIterable<Buffer> } = { size: 0, digest: () => hash.digest('hex'), stream: src };
  t.stream = (async function* () { for await (const c of src) { hash.update(c); t.size += c.length; yield c; } })();
  return t;
}

export const BACKUP_NAME = /^isodraw-backup-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.json\.gz$/;
export const backupName = (at: number) => `isodraw-backup-${new Date(at).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json.gz`;

/* ------------------------------------------------------------------ folder */
export function folderTarget(root: string, sub: string): BackupTarget {
  const base = resolve(root);
  const dir = resolve(base, sub || '.');
  if (dir !== base && !dir.startsWith(base + sep)) throw new Error('The backup folder must stay inside BACKUP_DIR');
  const file = (name: string) => { if (!BACKUP_NAME.test(name)) throw new Error('Not a backup file name'); return join(dir, name); };
  return {
    where: dir,
    async write(name, src) {
      const final = file(name), tmp = join(dir, `.${name}.partial`);
      await mkdir(dir, { recursive: true });
      // half-written files of a run that crashed (older than 6 hours: never one still being written)
      for (const n of await readdir(dir).catch(() => [] as string[])) {
        if (n.startsWith('.isodraw-backup-') && n.endsWith('.partial')) { const st = await stat(join(dir, n)).catch(() => null); if (st && Date.now() - st.mtimeMs > 6 * 3600e3) await rm(join(dir, n), { force: true }); }
      }
      const t = tally(src);
      try { await pipeline(Readable.from(t.stream), createWriteStream(tmp, { mode: 0o600 })); await rename(tmp, final); }
      catch (e) { await rm(tmp, { force: true }); throw e; }
      return { size: t.size, sha256: t.digest() };
    },
    async read(name) { const f = file(name); const st = await stat(f); return { stream: createReadStream(f), size: st.size }; },
    async list() {
      let names: string[] = [];
      try { names = await readdir(dir); } catch { return []; }
      const out: BackupObject[] = [];
      for (const n of names.filter((x) => BACKUP_NAME.test(x))) { const s = await stat(join(dir, n)); out.push({ name: n, size: s.size, at: s.mtimeMs }); }
      return out.sort((a, b) => b.name.localeCompare(a.name));
    },
    async remove(name) { await rm(file(name), { force: true }); },
  };
}

/* ------------------------------------------------------------------ S3 (SigV4) */
type S3Settings = AppSettings['backup']['s3'];
const hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest();
/** RFC 3986 encoding as S3 wants it ('/' kept in paths) */
const enc = (s: string, slash = false) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(slash ? /%2F/g : /$^/, '/');

export interface SignInput { method: string; host: string; path: string; query?: Record<string, string>; headers?: Record<string, string>; payloadHash: string;
  accessKey: string; secretKey: string; region: string; service?: string; amzDate: string }
/** AWS Signature Version 4: the Authorization header for one request (exported for the test vectors). */
export function signV4(i: SignInput): { authorization: string; signedHeaders: string; canonicalRequest: string } {
  const date = i.amzDate.slice(0, 8), service = i.service ?? 's3';
  const headers: Record<string, string> = { host: i.host, 'x-amz-content-sha256': i.payloadHash, 'x-amz-date': i.amzDate };
  for (const [k, v] of Object.entries(i.headers ?? {})) headers[k.toLowerCase()] = v;
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((k) => `${k}:${String(headers[k]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  const query = Object.entries(i.query ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
  const canonicalRequest = [i.method, enc(i.path, true), query, canonicalHeaders, signedHeaders, i.payloadHash].join('\n');
  const scope = `${date}/${i.region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', i.amzDate, scope, hex(canonicalRequest)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + i.secretKey, date), i.region), service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return { authorization: `AWS4-HMAC-SHA256 Credential=${i.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`, signedHeaders, canonicalRequest };
}

export const S3_PART = 32 * 1024 * 1024;
const xmlEsc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function s3Target(s: S3Settings, o: { timeoutMs?: number; partSize?: number } = {}): BackupTarget {
  const timeoutMs = o.timeoutMs ?? 60_000, partSize = Math.max(1, o.partSize ?? S3_PART);
  if (!s.bucket || !s.accessKey || !s.secretKey) throw new Error('The S3 bucket, access key and secret key are needed');
  const endpoint = new URL(s.endpoint || `https://s3.${s.region}.amazonaws.com`);
  const host = s.pathStyle ? endpoint.host : `${s.bucket}.${endpoint.host}`;
  const prefix = s.prefix;
  const keyPath = (name = '') => (s.pathStyle ? `/${s.bucket}/` : '/') + prefix + name;
  interface CallOpts { query?: Record<string, string>; body?: Buffer; type?: string; signal?: AbortSignal; timeout?: number }
  const call = async (method: string, name: string | null, c: CallOpts = {}) => {
    const query = c.query ?? {};
    const path = name === null ? (s.pathStyle ? `/${s.bucket}` : '/') : keyPath(name);
    const payloadHash = hex(c.body ?? '');
    const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const extra: Record<string, string> = c.type ? { 'content-type': c.type } : {};
    const { authorization } = signV4({ method, host, path, query, headers: extra, payloadHash, accessKey: s.accessKey, secretKey: s.secretKey, region: s.region, amzDate });
    const qs = Object.entries(query).map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&');
    const url = `${endpoint.protocol}//${host}${enc(path, true)}${qs ? '?' + qs : ''}`;
    const res = await fetch(url, { method, body: c.body ? new Uint8Array(c.body) : undefined, headers: { ...extra, authorization, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate },
      signal: c.signal ?? AbortSignal.timeout(c.timeout ?? timeoutMs) });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1], msg = /<Message>([^<]+)<\/Message>/.exec(text)?.[1];
      throw new Error(`S3 ${method} ${res.status}${code ? ' ' + code : ''}${msg ? ': ' + msg : ''}`);
    }
    return res;
  };
  return {
    where: `s3://${s.bucket}/${prefix}` + (s.endpoint ? ` (${endpoint.host})` : ''),
    async write(name, src) {
      const t = tally(src);
      let parts: Buffer[] = [], partLen = 0, uploadId = '';
      const etags: string[] = [];
      const sendPart = async () => {
        const body = Buffer.concat(parts, partLen); parts = []; partLen = 0;
        if (!uploadId) {
          const xml = await (await call('POST', name, { query: { uploads: '' }, type: 'application/gzip' })).text();
          uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(xml)?.[1] ?? '';
          if (!uploadId) throw new Error('S3 did not start the upload');
        }
        const res = await call('PUT', name, { query: { partNumber: String(etags.length + 1), uploadId }, body, timeout: Math.max(timeoutMs, 600_000) });
        etags.push(res.headers.get('etag') ?? '');
      };
      try {
        for await (const c of t.stream) { parts.push(c); partLen += c.length; if (partLen >= partSize) await sendPart(); }
        if (!uploadId) await call('PUT', name, { body: Buffer.concat(parts, partLen), type: 'application/gzip', timeout: Math.max(timeoutMs, 600_000) }); // small: one request
        else {
          if (partLen) await sendPart();
          const xml = `<CompleteMultipartUpload>${etags.map((e, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${xmlEsc(e)}</ETag></Part>`).join('')}</CompleteMultipartUpload>`;
          const done = await (await call('POST', name, { query: { uploadId }, body: Buffer.from(xml), type: 'application/xml', timeout: Math.max(timeoutMs, 600_000) })).text();
          // S3 may answer 200 and still report an error in the body
          if (/<Error>/.test(done)) throw new Error('S3 could not complete the upload: ' + (/<Message>([^<]+)<\/Message>/.exec(done)?.[1] ?? /<Code>([^<]+)<\/Code>/.exec(done)?.[1] ?? 'error'));
        }
      } catch (e) {
        if (uploadId) await call('DELETE', name, { query: { uploadId } }).catch(() => undefined);
        throw e;
      }
      return { size: t.size, sha256: t.digest() };
    },
    async read(name) {
      // no deadline for the whole download, but no more than `timeoutMs` without a byte
      const ctl = new AbortController();
      let timer = setTimeout(() => ctl.abort(), timeoutMs);
      let res: Response;
      try { res = await call('GET', name, { signal: ctl.signal }); } catch (e) { clearTimeout(timer); throw e; }
      const body = res.body;
      const size = Number(res.headers.get('content-length')) || null;
      const stream = (async function* () {
        try {
          if (!body) return;
          for await (const c of body as unknown as AsyncIterable<Uint8Array>) { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), timeoutMs); yield Buffer.from(c); }
        } finally { clearTimeout(timer); }
      })();
      return { stream, size };
    },
    async list() {
      const out: BackupObject[] = [];
      let token = '';
      for (let i = 0; i < 50; i++) {
        const q: Record<string, string> = { 'list-type': '2', prefix };
        if (token) q['continuation-token'] = token;
        const xml = await (await call('GET', null, { query: q })).text();
        for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = /<Key>([^<]+)<\/Key>/.exec(m[1])?.[1] ?? '';
          const name = key.slice(prefix.length);
          if (!BACKUP_NAME.test(name)) continue;
          out.push({ name, size: Number(/<Size>(\d+)<\/Size>/.exec(m[1])?.[1] ?? 0), at: Date.parse(/<LastModified>([^<]+)<\/LastModified>/.exec(m[1])?.[1] ?? '') || 0 });
        }
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '') : '';
        if (!token) break;
      }
      return out.sort((a, b) => b.name.localeCompare(a.name));
    },
    async remove(name) { await call('DELETE', name); },
  };
}

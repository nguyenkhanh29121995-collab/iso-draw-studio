/** v1.23 scale: backups and restores as streams (any size, one snapshot, one transaction), backup
 *  targets that write / read streams (folder: .partial files; S3: multipart), version thinning,
 *  stored diagram sizes and monthly audit-log partitions. Runs in memory, and against PostgreSQL
 *  when TEST_DATABASE_URL is set (scratch databases are created and dropped). */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type AddressInfo, type IncomingMessage, type Server } from 'node:http';
import { gunzipSync, gzipSync } from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';
import { createApp, defaultConfig } from '../src/app.js';
import { BackupScanner, backupJson, collectBackup, decodeUpload, gzipChunks, parseBackup, restoreBackup, summarizeBackup, type BackupEvent } from '../src/backup.js';
import { folderTarget, s3Target } from '../src/backupStore.js';
import { MemoryCache } from '../src/cache/memory.js';
import { MemoryStore } from '../src/store/memory.js';
import { PostgresStore } from '../src/store/postgres.js';
import type { Store, VersionRow } from '../src/store/types.js';

const pgAdmin = process.env.TEST_DATABASE_URL;
const stamp = Date.now().toString(36);
const made: string[] = [];
/** a fresh store: a scratch PostgreSQL database when TEST_DATABASE_URL is set, else memory */
async function freshStore(tag: string): Promise<Store> {
  if (!pgAdmin) return new MemoryStore();
  const name = `isodraw_v123_${tag}_${stamp}`;
  const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end();
  made.push(name);
  const u = new URL(pgAdmin); u.pathname = '/' + name;
  const s = new PostgresStore(u.toString()); await s.migrate();
  return s;
}
const stores: Store[] = [];
after(async () => {
  for (const s of stores) await s.close().catch(() => undefined);
  if (pgAdmin && made.length) { const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); for (const n of made) await c.query(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`); await c.end(); }
});

let clock = Date.parse('2026-12-04T09:00:00Z');
async function server(store: Store, admin = 'root@scale.vn') {
  const http = createServer(createApp(store, new MemoryCache(), defaultConfig({ adminEmails: [admin], now: () => clock })));
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const session = () => {
    let cookie = '';
    return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, raw?: Uint8Array) => {
      const res = await fetch(base + path, { method, headers: { 'X-Requested-With': 'isodraw', ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...headers },
        body: raw ? new Uint8Array(raw) : (body !== undefined ? JSON.stringify(body) : undefined) });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const buf = Buffer.from(await res.arrayBuffer());
      let json: any = null; try { json = JSON.parse(buf.toString('utf8')); } catch { /* a file */ } // eslint-disable-line @typescript-eslint/no-explicit-any
      return { status: res.status, body: json, buf, headers: res.headers };
    };
  };
  return { http, base, session, close: () => new Promise<void>((r) => http.close(() => r())) };
}
const doc = (label: string, n = 3) => ({ pages: [{ id: 'pg1', name: 'Trang 1', nodes: Array.from({ length: n }, (_, i) => ({ id: 'n' + i, type: 'server', label: `${label} ${i} — máy chủ`, x: i * 40, y: 0 })), edges: [] }], activePageId: 'pg1' });

/* ------------------------------------------------------------------ the stream format */
describe('v1.23 backup stream format', () => {
  it('reads any chunk size, skips unknown arrays and rejects every cut-off file', () => {
    const d = { format: 'isodraw-backup', version: 1, counts: { users: 2 }, settings: { a: 'x"}]y\\', b: [1, { c: '[' }] },
      users: [{ id: 'u1', name: 'Nguyễn Á 😀', s: '\\"' }, { id: 'u2', n: -1.5e3, t: true, f: null }], extra: [1, [2], { x: ']' }], projects: [] };
    const buf = Buffer.from('﻿' + JSON.stringify(d, null, 1));
    for (let size = 1; size <= buf.length; size += size < 40 ? 1 : 17) {
      const sc = new BackupScanner(), out: BackupEvent[] = [];
      for (let i = 0; i < buf.length; i += size) sc.push(buf.subarray(i, i + size), out);
      sc.end();
      const rows = out.filter((e) => e.kind === 'row').map((e) => (e as { row: unknown }).row);
      assert.deepEqual(rows, d.users, `chunk size ${size}`);
      assert.deepEqual((out.find((e) => e.kind === 'meta' && e.key === 'settings') as { value: unknown }).value, d.settings);
      assert.deepEqual(out.filter((e) => e.kind === 'section').map((e) => (e as { section: string }).section), ['users', 'extra', 'projects']);
    }
    let rejected = 0;
    for (let cut = 1; cut < buf.length; cut++) { try { const sc = new BackupScanner(); sc.push(buf.subarray(0, cut), []); sc.end(); } catch { rejected++; } }
    assert.equal(rejected, buf.length - 1);
    for (const bad of ['[1]', '{"a":1}x', '{"a" 1}', '{a:1}']) assert.throws(() => { const sc = new BackupScanner(); sc.push(Buffer.from(bad), []); sc.end(); });
    assert.throws(() => new BackupScanner(10).push(Buffer.from('{"users":[{"id":"0123456789abc"}]}'), []), /larger than/);
  });
  it('writes the same rows back, gzip or not, and counts them', async () => {
    const s = new MemoryStore();
    await s.createUser({ id: 'u1', email: 'a@b.vn', name: 'A', passwordHash: 'h', createdAt: 1 });
    await s.createProject({ id: 'p1', ownerId: 'u1', name: 'P', data: doc('x'), pages: 1, version: 1, createdAt: 1, updatedAt: 1, updatedBy: 'u1', deletedAt: null });
    const r = await s.openBackup();
    const counted = {};
    const gz: Buffer[] = []; for await (const c of gzipChunks(backupJson(r, 5, counted))) gz.push(c);
    assert.deepEqual(counted, { users: 1, groups: 0, groupMembers: 0, projects: 1, versions: 0, shares: 0, members: 0, projectGroups: 0, pageLocks: 0, userSettings: 0, prefs: 0, orgAssets: 0, blobs: 0, apiTokens: 0, webhooks: 0 });
    const parsed = JSON.parse(gunzipSync(Buffer.concat(gz)).toString());
    assert.deepEqual(parsed.projects[0].data, doc('x'));
    assert.equal(parsed.counts.projects, 1);
    const sum = await summarizeBackup(parseBackup(decodeUpload((async function* () { yield* gz; })())));
    assert.equal(sum.counts.projects, 1); assert.equal(sum.createdAt, 5);
  });
});

/* ------------------------------------------------------------------ through the API */
describe(`v1.23 backups through the API (${pgAdmin ? 'PostgreSQL' : 'memory'})`, () => {
  let src: Store, dst: Store, a: Awaited<ReturnType<typeof server>>, b: Awaited<ReturnType<typeof server>>;
  let admin: ReturnType<Awaited<ReturnType<typeof server>>['session']>, owner: typeof admin, admin2: typeof admin;
  let gzFile: Buffer;
  before(async () => {
    src = await freshStore('src'); dst = await freshStore('dst'); stores.push(src, dst);
    a = await server(src); b = await server(dst);
    admin = a.session(); owner = a.session(); admin2 = b.session();
    assert.equal((await admin('POST', '/api/auth/register', { email: 'root@scale.vn', password: 'secret-123', name: 'Root' })).status, 201);
    assert.equal((await owner('POST', '/api/auth/register', { email: 'lan@scale.vn', password: 'secret-123', name: 'Lan' })).status, 201);
    for (let i = 0; i < 25; i++) assert.equal((await owner('POST', '/api/projects', { id: `sc-p${i}`, name: `Sơ đồ ${i}`, data: doc('p' + i, 40) })).status, 201);
    const cur = await owner('GET', '/api/projects/sc-p0');
    assert.equal((await owner('PUT', '/api/projects/sc-p0', { name: 'Sơ đồ 0', data: doc('edited', 40), baseVersion: cur.body.version, label: 'Bản đặt tên' })).status, 200);
    // the second server's admin signs up first, as after a disaster: same e-mail, another id
    assert.equal((await admin2('POST', '/api/auth/register', { email: 'root@scale.vn', password: 'other-pass-1', name: 'New root' })).status, 201);
  });
  after(async () => { await a.close(); await b.close(); });

  it('downloads a .json.gz stream whose rows match its counts; asking first says if it may', async () => {
    assert.equal((await admin('GET', '/api/admin/backup/check')).status, 200);
    assert.equal((await owner('GET', '/api/admin/backup/check')).status, 403);
    const dl = await admin('GET', '/api/admin/backup?gz=1');
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('content-type'), 'application/gzip');
    assert.match(String(dl.headers.get('content-disposition')), /isodraw-backup-[\d-]+\.json\.gz/);
    gzFile = dl.buf;
    const d = JSON.parse(gunzipSync(gzFile).toString());
    assert.equal(d.format, 'isodraw-backup');
    assert.equal(d.counts.projects, 25); assert.equal(d.projects.length, 25);
    assert.equal(d.counts.versions, d.versions.length);
    assert.ok(d.versions.some((v: { label: string | null }) => v.label === 'Bản đặt tên'));
    assert.deepEqual(d.projects.find((p: { id: string }) => p.id === 'sc-p0').data, doc('edited', 40));
    // the plain JSON form still works for scripts (gzip only on the wire)
    const plain = await admin('GET', '/api/admin/backup');
    assert.equal(plain.body.counts.projects, 25);
  });
  it('restores an uploaded .json.gz into another server; the admin there keeps the account and session', async () => {
    const r = await admin2('POST', '/api/admin/backup/restore', undefined, { 'Content-Type': 'application/octet-stream' }, gzFile);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.projects, 25); assert.equal(r.body.users, 2);
    // still signed in (same account here, now with the backup's password and name)
    const me = await admin2('GET', '/api/auth/me');
    assert.equal(me.body.user.email, 'root@scale.vn'); assert.equal(me.body.user.name, 'Root');
    const lan = b.session();
    assert.equal((await lan('POST', '/api/auth/login', { email: 'lan@scale.vn', password: 'secret-123' })).status, 200);
    assert.deepEqual((await lan('GET', '/api/projects/sc-p0')).body.data, doc('edited', 40));
    assert.equal((await lan('GET', '/api/projects')).body.projects.length, 25);
    // again, as plain JSON: same result (rows with the same id are overwritten)
    const again = await admin2('POST', '/api/admin/backup/restore', undefined, { 'Content-Type': 'application/octet-stream' }, gunzipSync(gzFile));
    assert.equal(again.status, 200); assert.equal(again.body.projects, 25);
    // the JSON API {dump} keeps working
    const old = await admin2('POST', '/api/admin/backup/restore', { dump: JSON.parse(gunzipSync(gzFile).toString()) });
    assert.equal(old.status, 200, JSON.stringify(old.body));
    // scripts: an admin API token uploads the file as it is; a read-only token may download but not restore
    const tok = async (scope: string) => (await admin2('POST', '/api/admin/tokens', { name: 'drill-' + scope, scope })).body.token as string;
    const adminTok = await tok('admin'), readTok = await tok('read');
    const up = (token: string) => fetch(b.base + '/api/admin/backup/restore', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/gzip' }, body: new Uint8Array(gzFile) });
    assert.equal((await up(adminTok)).status, 200);
    assert.equal((await up(readTok)).status, 403);
    const got = await fetch(b.base + '/api/admin/backup?gz=1', { headers: { Authorization: 'Bearer ' + readTok } });
    assert.equal(got.status, 403, 'a backup holds password hashes: admin tokens only');
    assert.equal((await fetch(b.base + '/api/admin/backup?gz=1', { headers: { Authorization: 'Bearer ' + adminTok } })).status, 200);
  });
  it('a cut-off or damaged upload changes nothing', async () => {
    const lan = b.session();
    await lan('POST', '/api/auth/login', { email: 'lan@scale.vn', password: 'secret-123' });
    const before = (await lan('GET', '/api/projects')).body.projects.length;
    // a newer version of the file with one project renamed, then cut in half: the rename must not land
    const d = JSON.parse(gunzipSync(gzFile).toString());
    d.projects.find((p: { id: string }) => p.id === 'sc-p1').name = 'SHOULD NOT APPEAR';
    const full = Buffer.from(JSON.stringify(d));
    const cut = await admin2('POST', '/api/admin/backup/restore', undefined, { 'Content-Type': 'application/octet-stream' }, gzipSync(full.subarray(0, Math.floor(full.length * 0.8))));
    assert.equal(cut.status, 422); assert.match(cut.body.error, /ends early/);
    assert.equal((await lan('GET', '/api/projects/sc-p1')).body.name, 'Sơ đồ 1');
    // a row the database refuses (a share link pointing at a project that does not exist) rolls everything back
    d.shares = [{ id: 'sh-x', projectId: 'missing', token: 't', role: 'view', createdBy: null, expiresAt: null, createdAt: 1 }];
    d.counts.shares = 1;
    const refused = await admin2('POST', '/api/admin/backup/restore', undefined, { 'Content-Type': 'application/gzip' }, gzipSync(Buffer.from(JSON.stringify(d))));
    if (pgAdmin) { assert.equal(refused.status, 422); assert.match(refused.body.error, /nothing was changed/); assert.equal((await lan('GET', '/api/projects/sc-p1')).body.name, 'Sơ đồ 1'); }
    // counts in the header that the rows do not match
    d.shares = []; d.counts.projects = 26;
    const short = await admin2('POST', '/api/admin/backup/restore', undefined, { 'Content-Type': 'application/octet-stream' }, Buffer.from(JSON.stringify(d)));
    assert.equal(short.status, 422); assert.match(short.body.error, /does not hold every row/);
    assert.equal((await lan('GET', '/api/projects')).body.projects.length, before);
    // other content types are still refused (cross-site forms)
    assert.equal((await admin2('POST', '/api/admin/backup/restore', undefined, { 'Content-Type': 'text/plain' }, Buffer.from('{}'))).status, 415);
    assert.equal((await lan('POST', '/api/admin/backup/restore', undefined, { 'Content-Type': 'application/octet-stream' }, gzFile)).status, 403);
  });
  it('reads one snapshot: what is written meanwhile is not half in the backup', async () => {
    const r = await src.openBackup();
    try {
      const n0 = r.counts.projects;
      await src.createProject({ id: 'sc-late', ownerId: (await src.getUserByEmail('lan@scale.vn'))!.id, name: 'late', data: doc('late'), pages: 1, version: 1, createdAt: clock, updatedAt: clock, updatedBy: null, deletedAt: null });
      let seen = 0; for await (const batch of r.rows('projects')) seen += batch.length;
      assert.equal(seen, n0);
    } finally { await r.close(); }
    assert.ok((await collectBackup(src, clock)).projects.some((p) => p.id === 'sc-late'));
  });
});

/* ------------------------------------------------------------------ targets */
describe('v1.23 backup targets', () => {
  const bytes = (n: number) => randomBytes(n);
  async function* chunks(buf: Buffer, size = 777, failAt = -1) { for (let i = 0; i < buf.length; i += size) { if (failAt >= 0 && i >= failAt) throw new Error('database went away'); yield buf.subarray(i, i + size); } }
  const all = async (s: AsyncIterable<Buffer>) => { const p: Buffer[] = []; for await (const c of s) p.push(c); return Buffer.concat(p); };
  const NAME = (k: number) => `isodraw-backup-2026-12-0${k}-02-00-00.json.gz`;

  it('a folder shows only finished files; a failed write leaves nothing behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iso123-'));
    const t = folderTarget(dir, 'f');
    const data = bytes(20_000);
    const w = await t.write(NAME(1), chunks(data));
    assert.equal(w.size, 20_000);
    assert.deepEqual(await all((await t.read(NAME(1))).stream), data);
    await assert.rejects(t.write(NAME(2), chunks(data, 777, 5000)), /database went away/);
    assert.deepEqual(readdirSync(join(dir, 'f')), [NAME(1)]);
    // a .partial from a crashed run is cleared once it is old
    const stale = join(dir, 'f', `.${NAME(3)}.partial`); writeFileSync(stale, 'x'); utimesSync(stale, new Date(Date.now() - 7 * 3600e3), new Date(Date.now() - 7 * 3600e3));
    await t.write(NAME(4), chunks(bytes(10)));
    assert.deepEqual(readdirSync(join(dir, 'f')).sort(), [NAME(1), NAME(4)]);
    assert.deepEqual((await t.list()).map((x) => x.name), [NAME(4), NAME(1)]);
  });

  it('S3: one PUT for a small file, a multipart upload for a big one; a failure aborts it', async () => {
    const objects = new Map<string, Buffer>(), uploads = new Map<string, Buffer[]>(), seen: string[] = [];
    let failParts = false;
    const s3: Server = createServer(async (req: IncomingMessage, res) => {
      if (!/^AWS4-HMAC-SHA256 Credential=AK\//.test(String(req.headers.authorization ?? ''))) { res.writeHead(403); res.end(); return; }
      const u = new URL(req.url!, 'http://x'), key = decodeURIComponent(u.pathname);
      const body: Buffer[] = []; for await (const c of req) body.push(c as Buffer);
      const q = u.searchParams;
      seen.push(`${req.method} ${q.has('uploads') ? 'uploads' : q.has('partNumber') ? 'part' + q.get('partNumber') : q.has('uploadId') ? 'uploadId' : 'object'}`);
      if (req.method === 'POST' && q.has('uploads')) { const id = 'up' + uploads.size; uploads.set(id, []); res.end(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`); return; }
      if (req.method === 'PUT' && q.has('partNumber')) {
        if (failParts && q.get('partNumber') === '2') { res.writeHead(500); res.end('<Error><Code>InternalError</Code></Error>'); return; }
        uploads.get(q.get('uploadId')!)![Number(q.get('partNumber')) - 1] = Buffer.concat(body); res.setHeader('ETag', `"e${q.get('partNumber')}"`); res.end(); return;
      }
      if (req.method === 'POST' && q.has('uploadId')) {
        const xml = Buffer.concat(body).toString(); const parts = [...xml.matchAll(/<ETag>&quot;e(\d+)&quot;<\/ETag>/g)].map((m) => Number(m[1]));
        const got = uploads.get(q.get('uploadId')!)!; assert.deepEqual(parts, got.map((_, i) => i + 1));
        objects.set(key, Buffer.concat(got)); res.end('<CompleteMultipartUploadResult/>'); return;
      }
      if (req.method === 'DELETE' && q.has('uploadId')) { uploads.delete(q.get('uploadId')!); res.writeHead(204); res.end(); return; }
      if (req.method === 'PUT') { objects.set(key, Buffer.concat(body)); res.end(); return; }
      const o = objects.get(key); if (!o) { res.writeHead(404); res.end(); return; }
      res.setHeader('Content-Length', String(o.length)); res.end(o);
    });
    await new Promise<void>((r) => s3.listen(0, '127.0.0.1', r));
    const endpoint = `http://127.0.0.1:${(s3.address() as AddressInfo).port}`;
    const t = s3Target({ endpoint, region: 'ap-southeast-1', bucket: 'bk', prefix: 'iso/', accessKey: 'AK', secretKey: 'SK', pathStyle: true }, { partSize: 4096 });
    const small = bytes(1000), big = bytes(10_500);
    await t.write(NAME(1), chunks(small));
    assert.deepEqual(seen, ['PUT object']);
    seen.length = 0;
    const w = await t.write(NAME(2), chunks(big, 1000));
    assert.equal(w.size, 10_500);
    assert.deepEqual(seen, ['POST uploads', 'PUT part1', 'PUT part2', 'PUT part3', 'POST uploadId']);
    const back = await t.read(NAME(2));
    assert.equal(back.size, 10_500); assert.deepEqual(await all(back.stream), big);
    seen.length = 0; failParts = true;
    await assert.rejects(t.write(NAME(3), chunks(big, 1000)), /S3 PUT 500 InternalError/);
    assert.deepEqual(seen.slice(-1), ['DELETE uploadId']);
    assert.equal(uploads.size, 1); // only the finished upload's record is left; the failed one was aborted
    s3.close();
  });

  it('automatic backups stream into the folder, are read back, and a changed file fails the check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iso123-auto-'));
    const store = new MemoryStore();
    const http = createServer(createApp(store, new MemoryCache(), defaultConfig({ adminEmails: ['ops@scale.vn'], backupDir: dir })));
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'isodraw', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
    };
    await call('POST', '/api/auth/register', { email: 'ops@scale.vn', password: 'secret-123' });
    for (let i = 0; i < 5; i++) await call('POST', '/api/projects', { id: 'auto-' + i, name: 'A' + i, data: doc('a' + i, 30) });
    const s = (await call('GET', '/api/admin/settings')).body.settings;
    s.backup = { ...s.backup, enabled: true, target: 'folder', folder: 'nightly', keep: 3 };
    assert.equal((await call('PUT', '/api/admin/settings', { settings: s })).status, 200);
    const run = (await call('POST', '/api/admin/backups/run', {})).body;
    assert.equal(run.ok, true, run.error); assert.equal(run.verified, true); assert.equal(run.counts.projects, 5);
    const file = join(dir, 'nightly', run.name);
    assert.equal(JSON.parse(gunzipSync(readFileSync(file)).toString()).projects.length, 5);
    // the stored file can be downloaded as it is
    const dl = await fetch(`${base}/api/admin/backups/file/${run.name}`, { headers: { Cookie: cookie } });
    assert.equal(dl.headers.get('content-length'), String(readFileSync(file).length));
    assert.deepEqual(Buffer.from(await dl.arrayBuffer()), readFileSync(file));
    // one changed byte: the check notices (gzip CRC, or the JSON breaks)
    const raw = readFileSync(file); raw[Math.floor(raw.length / 2)] ^= 0xff; writeFileSync(file, raw);
    const v = (await call('POST', '/api/admin/backups/verify', { name: run.name })).body;
    assert.equal(v.ok, false); assert.match(v.error, /not a complete backup|damaged|incorrect|invalid/i);
    await new Promise<void>((r) => http.close(() => r()));
  });
});

/* ------------------------------------------------------------------ versions */
describe(`v1.23 version thinning (${pgAdmin ? 'PostgreSQL' : 'memory'})`, () => {
  it('keeps a day of everything, then the newest per day for 30 days, then per week; named versions stay', async () => {
    const st = await freshStore('thin'); stores.push(st);
    const now = Date.parse('2026-12-04T09:00:00Z'), H = 3600e3, D = 24 * H;
    await st.createUser({ id: 'tu', email: 't@scale.vn', name: 'T', passwordHash: 'h', createdAt: 1 });
    for (const id of ['tp', 'tq']) await st.createProject({ id, ownerId: 'tu', name: id, data: doc(id), pages: 1, version: 1, createdAt: 1, updatedAt: 1, updatedBy: 'tu', deletedAt: null });
    let n = 0;
    const v = async (pid: string, at: number, label: string | null = null) => { const row: Omit<VersionRow, 'authorName'> = { id: `v${++n}`, projectId: pid, version: n, label, data: doc('v' + n), authorId: 'tu', createdAt: at }; await st.createVersion(row); return row.id; };
    const recent = [await v('tp', now - 1 * H), await v('tp', now - 5 * H), await v('tp', now - 23 * H)];          // last day: all kept
    const day2 = [await v('tp', now - 2 * D - 3 * H), await v('tp', now - 2 * D - 2 * H), await v('tp', now - 2 * D - 1 * H)]; // one day: newest kept
    const named = await v('tp', now - 2 * D - 4 * H, 'Trước khi đổi');                                                   // named: kept
    // 60 days back: four versions in one week (Monday 2026-10-05 … Sunday 2026-10-11) and one in the week before
    const wk = [await v('tp', Date.parse('2026-10-05T10:00:00Z')), await v('tp', Date.parse('2026-10-07T10:00:00Z')), await v('tp', Date.parse('2026-10-09T10:00:00Z')), await v('tp', Date.parse('2026-10-11T22:00:00Z'))];
    const prevWeek = await v('tp', Date.parse('2026-10-04T10:00:00Z'));
    const other = [await v('tq', now - 2 * D - 3 * H), await v('tq', now - 2 * D - 1 * H)];
    assert.equal(await st.thinVersions({ now, projectId: 'tp' }), 2 + 3);
    const left = new Set((await st.listVersions('tp', 100)).map((x) => x.id));
    assert.deepEqual([...left].sort(), [...recent, day2[2], named, wk[3], prevWeek].sort());
    assert.equal((await st.listVersions('tq', 100)).length, 2, 'only the project asked for');
    assert.equal(await st.thinVersions({ now }), 1); // every project
    assert.deepEqual((await st.listVersions('tq', 100)).map((x) => x.id), [other[1]]);
    assert.equal(await st.thinVersions({ now }), 0);
  });
});

/* ------------------------------------------------------------------ PostgreSQL only */
describe('v1.23 stored sizes and audit partitions (PostgreSQL)', { skip: !pgAdmin }, () => {
  let st: PostgresStore;
  before(async () => { st = await freshStore('pg') as PostgresStore; stores.push(st); });
  it('sizes are stored on write and filled in later for older rows', async () => {
    await st.createUser({ id: 'su', email: 's@scale.vn', name: 'S', passwordHash: 'h', createdAt: 1 });
    await st.createProject({ id: 'sp', ownerId: 'su', name: 'p', data: doc('a', 10), pages: 1, version: 1, createdAt: 1, updatedAt: 1, updatedBy: 'su', deletedAt: null });
    const size = async () => {
      const row = (await st.pool.query(`SELECT data_bytes, octet_length(data::text) AS real FROM projects WHERE id = 'sp'`)).rows[0];
      assert.equal(Number(row.data_bytes), Number(row.real));
      return Number(row.real);
    };
    const s1 = await size();
    assert.equal((await st.updateProject('sp', 1, { name: 'p', data: doc('a much longer label to grow the diagram', 30), pages: 1, updatedBy: 'su' }, 2)).ok, true);
    assert.ok((await size()) > s1);
    // a row from before v1.23 (no size yet) still counts, and the background fill stores it
    await st.pool.query('UPDATE projects SET data_bytes = NULL');
    const usage = (await st.userUsage('su')).bytes;
    assert.ok(usage > 0);
    assert.ok((await st.backfillSizes(10)) >= 1);
    assert.equal(await st.backfillSizes(10), 0);
    assert.equal((await st.userUsage('su')).bytes, usage);
    assert.equal(Number((await st.pool.query('SELECT COUNT(*) FROM projects WHERE data_bytes IS NULL')).rows[0].count), 0);
  });
  it('audit months are made ahead, expired months dropped whole, stray rows moved into their month', async () => {
    const now = Date.parse('2026-12-04T09:00:00Z');
    const parts = async () => (await st.pool.query(`SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'audit_log'::regclass ORDER BY 1`)).rows.map((r) => r.relname as string);
    await st.maintainAudit(now, 0);
    for (const m of ['audit_log_202612', 'audit_log_202701', 'audit_log_202702', 'audit_log_default']) assert.ok((await parts()).includes(m), m);
    // entries from long ago land in the default partition until their month exists
    const at = (iso: string) => Date.parse(iso);
    for (const t of ['2025-06-10T00:00:00Z', '2025-06-20T00:00:00Z', '2026-03-15T00:00:00Z', '2026-12-01T00:00:00Z']) await st.addAudit({ at: at(t), actorId: null, actorEmail: null, action: 'test.e', target: t, ip: null });
    assert.equal(Number((await st.pool.query('SELECT COUNT(*) FROM audit_log_default')).rows[0].count), 3);
    // making June 2025 moves its rows out of the default partition
    await st.maintainAudit(Date.parse('2025-06-15T00:00:00Z'), 0);
    assert.ok((await parts()).includes('audit_log_202506'));
    assert.equal(Number((await st.pool.query('SELECT COUNT(*) FROM audit_log_202506')).rows[0].count), 2);
    // keep 200 days: June–August 2025 are dropped whole, the March 2026 row is deleted from the default partition
    const r = await st.maintainAudit(now, 200);
    assert.equal(r.droppedMonths, 3); assert.equal(r.deleted, 3);
    assert.ok(!(await parts()).includes('audit_log_202506'));
    assert.deepEqual((await st.listAudit({ limit: 10, action: 'test.' })).map((e) => e.target), ['2026-12-01T00:00:00Z']);
    // ids keep counting, newest first
    await st.addAudit({ at: now, actorId: null, actorEmail: null, action: 'test.f', target: 'x', ip: null });
    const list = await st.listAudit({ limit: 2 });
    assert.equal(list[0].action, 'test.f'); assert.ok(list[0].id > list[1].id);
  });
  it('a backup of PostgreSQL restores into PostgreSQL row for row (diagrams leave as JSON text)', async () => {
    const other = await freshStore('pg2') as PostgresStore; stores.push(other);
    const r = await st.openBackup();
    const gz: Buffer[] = []; for await (const c of gzipChunks(backupJson(r, now()))) gz.push(c);
    await r.close();
    const res = await restoreBackup(other, parseBackup(decodeUpload((async function* () { yield* gz; })())));
    assert.equal(res.counts.projects, 1);
    assert.deepEqual((await other.getProject('sp'))!.data, (await st.getProject('sp'))!.data);
    const sizes = await other.pool.query(`SELECT data_bytes = octet_length(data::text) AS ok FROM projects`);
    assert.ok(sizes.rows.every((x) => x.ok));
  });
});
const now = () => clock;

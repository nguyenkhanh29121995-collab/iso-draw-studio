/** v1.23 — backups as streams. A backup is written and read one record at a time, so a database of any
 *  size needs only a little memory (before, the whole database was built as one object and one JSON
 *  string, which stops working past a few hundred MB). The file format does not change:
 *
 *    {"format":"isodraw-backup","version":1,"createdAt":…,"counts":{…},"settings":{…},"users":[…],…}
 *
 *  so backups from older versions restore, and new ones open in any JSON tool. `counts` is new: the
 *  number of rows per section, from the same snapshot, so a file can be checked without trusting it. */
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { RAW_DATA, type BackupCounts, type BackupDump, type BackupReader, type BackupSection, type Store } from './store/types.js';

/** written in this order — also the order a restore needs: accounts and groups before what they own */
export const BACKUP_SECTIONS: readonly BackupSection[] = ['users', 'groups', 'groupMembers', 'projects', 'versions', 'shares', 'members', 'projectGroups', 'pageLocks', 'userSettings', 'prefs', 'orgAssets', 'blobs', 'apiTokens', 'webhooks'];
const SECTION_SET = new Set<string>(BACKUP_SECTIONS);
/** every backup since v1.5 has these (the later sections are optional) */
const REQUIRED: readonly BackupSection[] = ['users', 'projects', 'versions', 'shares', 'members', 'userSettings', 'prefs', 'groups', 'groupMembers'];
/** rows per database round trip: big rows (diagrams, pictures) in small batches */
export const BATCH: Record<BackupSection, number> = { users: 500, groups: 500, groupMembers: 500, projects: 20, versions: 20, shares: 500, members: 500, projectGroups: 500, pageLocks: 500, userSettings: 200, prefs: 200, orgAssets: 20, blobs: 20, apiTokens: 500, webhooks: 500 };

export class BackupFormatError extends Error {}
const bad = (msg: string) => new BackupFormatError(msg);

/* ------------------------------------------------------------------ writing */
/** one row as JSON; a row carrying its `data` as JSON text gets it spliced in unparsed */
export function rowJson(row: unknown): string {
  const raw = (row as { [RAW_DATA]?: string } | null)?.[RAW_DATA];
  if (raw === undefined) return JSON.stringify(row);
  const head = JSON.stringify(row); // the symbol key is not serialised
  return head.length > 2 ? head.slice(0, -1) + ',"data":' + raw + '}' : '{"data":' + raw + '}';
}

/** The backup as JSON text, in pieces of about 64 KB. `counted` receives the rows written per section. */
export async function* backupJson(r: BackupReader, createdAt: number, counted: BackupCounts = {}): AsyncGenerator<string> {
  yield `{"format":"isodraw-backup","version":1,"createdAt":${Math.round(createdAt)},"counts":${JSON.stringify(r.counts)},"settings":${JSON.stringify(r.settings ?? null)}`;
  for (const s of BACKUP_SECTIONS) {
    let out = `,"${s}":[`, n = 0;
    for await (const batch of r.rows(s)) {
      for (const row of batch) {
        out += (n ? ',' : '') + rowJson(row); n++;
        if (out.length >= 65536) { yield out; out = ''; }
      }
    }
    yield out + ']';
    counted[s] = n;
  }
  yield '}';
}

/** a reader's rows as JSON text that closes the reader (its database snapshot) however the stream ends */
export async function* backupText(r: BackupReader, createdAt: number, counted?: BackupCounts): AsyncGenerator<string> {
  try { yield* backupJson(r, createdAt, counted); } finally { await r.close(); }
}

/** gzip a stream of text / bytes (zlib works off the main thread) */
export async function* gzipChunks(src: AsyncIterable<string | Buffer>, level = 6): AsyncGenerator<Buffer> {
  const gz = createGzip({ level });
  const feeding = pipeline(Readable.from(src), gz).catch((e) => { gz.destroy(e as Error); });
  try { for await (const c of gz) yield c as Buffer; } finally { gz.destroy(); await feeding; }
}

/** an upload: gzip (starts with 1f 8b) is unpacked on the way, plain JSON passes through */
export async function* decodeUpload(src: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  const it = src[Symbol.asyncIterator]();
  let head: Buffer = Buffer.alloc(0);
  while (head.length < 2) { const n = await it.next(); if (n.done) break; head = head.length ? Buffer.concat([head, n.value as Buffer]) : (n.value as Buffer); }
  const rest = async function* () { if (head.length) yield head; for (;;) { const n = await it.next(); if (n.done) return; yield n.value as Buffer; } };
  if (head[0] !== 0x1f || head[1] !== 0x8b) { yield* rest(); return; }
  const gz = createGunzip();
  const feeding = pipeline(Readable.from(rest()), gz).catch((e) => { gz.destroy(e as Error); });
  try { for await (const c of gz) yield c as Buffer; } finally { gz.destroy(); await feeding; }
}

/* ------------------------------------------------------------------ reading */
export type BackupEvent =
  | { kind: 'meta'; key: string; value: unknown }
  /** an array began at the top level (a known section or not) */
  | { kind: 'section'; section: string }
  | { kind: 'row'; section: BackupSection; row: unknown };

type Mode = 'start' | 'key' | 'colon' | 'value' | 'array' | 'done';
interface Cap { kind: 'string' | 'container' | 'scalar'; ctx: 'key' | 'value' | 'element'; from: number; parts: Buffer[]; size: number; depth: number; inStr: boolean; esc: boolean; skip: boolean }
const isWs = (b: number) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09;

/** A streaming reader for the backup format: a top-level object whose array values are read one
 *  element at a time (each element is parsed on its own with JSON.parse). Works on bytes — JSON's
 *  structural characters are ASCII and never part of a multi-byte UTF-8 character — and keeps only
 *  the element being read in memory. Arrays under keys that are not backup sections are skipped. */
export class BackupScanner {
  private mode: Mode = 'start';
  private key = '';
  private section: string | null = null;
  private cap: Cap | null = null;
  bytes = 0;
  constructor(private readonly maxValueBytes = 512 * 1024 * 1024) {}

  push(chunk: Buffer, out: BackupEvent[]): void {
    const n = chunk.length;
    let i = 0;
    this.bytes += n;
    while (i < n) {
      const cap = this.cap;
      if (cap) {
        const start = cap.from >= 0 ? cap.from : i;
        cap.from = -1;
        let end = -1;
        if (cap.kind === 'container') {
          for (; i < n; i++) {
            const b = chunk[i];
            if (cap.inStr) { if (cap.esc) cap.esc = false; else if (b === 0x5c) cap.esc = true; else if (b === 0x22) cap.inStr = false; continue; }
            if (b === 0x22) cap.inStr = true;
            else if (b === 0x7b || b === 0x5b) cap.depth++;
            else if ((b === 0x7d || b === 0x5d) && --cap.depth === 0) { end = ++i; break; }
          }
        } else if (cap.kind === 'string') {
          for (; i < n; i++) { const b = chunk[i]; if (cap.esc) cap.esc = false; else if (b === 0x5c) cap.esc = true; else if (b === 0x22) { end = ++i; break; } }
        } else {
          for (; i < n; i++) { const b = chunk[i]; if (b === 0x2c || b === 0x7d || b === 0x5d || isWs(b)) { end = i; break; } }
        }
        this.keep(cap, chunk.subarray(start, end < 0 ? n : end));
        if (end < 0) return; // the value continues in the next chunk
        this.cap = null;
        this.finish(cap, out);
        continue;
      }
      const b = chunk[i];
      if (isWs(b)) { i++; continue; }
      switch (this.mode) {
        case 'start':
          if (b === 0xef || b === 0xbb || b === 0xbf) { i++; break; } // a UTF-8 byte-order mark
          if (b !== 0x7b) throw bad('This file is not an Iso Draw Studio backup');
          this.mode = 'key'; i++; break;
        case 'key':
          if (b === 0x2c) { i++; break; }
          if (b === 0x7d) { this.mode = 'done'; i++; break; }
          if (b !== 0x22) throw bad('The backup file is damaged');
          i = this.begin('string', 'key', i); break;
        case 'colon':
          if (b !== 0x3a) throw bad('The backup file is damaged');
          this.mode = 'value'; i++; break;
        case 'value':
          if (b === 0x5b) { this.section = this.key; out.push({ kind: 'section', section: this.key }); this.mode = 'array'; i++; break; }
          i = this.begin(b === 0x22 ? 'string' : b === 0x7b ? 'container' : 'scalar', 'value', i); break;
        case 'array':
          if (b === 0x2c) { i++; break; }
          if (b === 0x5d) { this.section = null; this.mode = 'key'; i++; break; }
          i = this.begin(b === 0x22 ? 'string' : b === 0x7b || b === 0x5b ? 'container' : 'scalar', 'element', i); break;
        case 'done':
          throw bad('The backup file has extra data after its end');
      }
    }
    // a value that began on this chunk's last byte: keep its opening quote / bracket
    if (this.cap && this.cap.from >= 0) { this.keep(this.cap, chunk.subarray(this.cap.from)); this.cap.from = -1; }
  }
  /** the input ended: it must have been one complete object */
  end(): void {
    if (this.cap || this.mode !== 'done') throw bad('The backup file ends early — it was cut off while being copied or downloaded');
  }

  private begin(kind: Cap['kind'], ctx: Cap['ctx'], i: number): number {
    const skip = ctx === 'element' && !SECTION_SET.has(this.section ?? '');
    this.cap = { kind, ctx, from: i, parts: [], size: 0, depth: kind === 'container' ? 1 : 0, inStr: false, esc: false, skip };
    return kind === 'scalar' ? i : i + 1; // past the opening quote / bracket
  }
  private keep(cap: Cap, part: Buffer) {
    if (!part.length) return;
    cap.size += part.length;
    if (cap.skip) return;
    if (cap.size > this.maxValueBytes) throw bad(`A record in this backup is larger than ${Math.round(this.maxValueBytes / 1048576)} MB`);
    cap.parts.push(part);
  }
  private finish(cap: Cap, out: BackupEvent[]) {
    if (cap.skip) return;
    const text = (cap.parts.length === 1 ? cap.parts[0] : Buffer.concat(cap.parts, cap.size)).toString('utf8');
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw bad('The backup file is damaged'); }
    if (cap.ctx === 'key') { this.key = String(value); this.mode = 'colon'; }
    else if (cap.ctx === 'value') { out.push({ kind: 'meta', key: this.key, value }); this.mode = 'key'; }
    else out.push({ kind: 'row', section: this.section as BackupSection, row: value });
  }
}

export async function* parseBackup(src: AsyncIterable<Buffer>, maxValueBytes?: number): AsyncGenerator<BackupEvent> {
  const sc = new BackupScanner(maxValueBytes);
  const out: BackupEvent[] = [];
  for await (const chunk of src) {
    sc.push(chunk, out);
    if (out.length) { for (const e of out) yield e; out.length = 0; }
  }
  sc.end();
}

/** the events of a backup already in memory (the JSON API: {"dump": {...}}) */
export function* eventsFromObject(d: unknown): Generator<BackupEvent> {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw bad('This file is not an Iso Draw Studio backup');
  for (const [key, value] of Object.entries(d as Record<string, unknown>)) {
    if (!Array.isArray(value)) { yield { kind: 'meta', key, value }; continue; }
    yield { kind: 'section', section: key };
    if (SECTION_SET.has(key)) for (const row of value) yield { kind: 'row', section: key as BackupSection, row };
  }
}

export interface BackupSummary { format: unknown; version: unknown; createdAt: number | null; declared: BackupCounts | null; counts: BackupCounts; sections: string[]; bytes: number }
/** Read a whole backup without keeping it: header, rows per section (to check a stored file). */
export async function summarizeBackup(events: AsyncIterable<BackupEvent>): Promise<BackupSummary> {
  const s: BackupSummary = { format: undefined, version: undefined, createdAt: null, declared: null, counts: {}, sections: [], bytes: 0 };
  for await (const e of events) {
    if (e.kind === 'meta') {
      if (e.key === 'format') s.format = e.value; else if (e.key === 'version') s.version = e.value;
      else if (e.key === 'createdAt' && typeof e.value === 'number') s.createdAt = e.value;
      else if (e.key === 'counts' && e.value && typeof e.value === 'object') s.declared = e.value as BackupCounts;
    } else if (e.kind === 'section') s.sections.push(e.section);
    else s.counts[e.section] = (s.counts[e.section] ?? 0) + 1;
  }
  return s;
}
/** a summary must describe a complete backup whose rows match what its header says */
export function checkSummary(s: BackupSummary) {
  if (s.format !== 'isodraw-backup' || s.version !== 1) throw bad('This file is not an Iso Draw Studio backup');
  const missing = REQUIRED.filter((x) => !s.sections.includes(x));
  if (missing.length) throw bad('The backup is not complete — missing: ' + missing.join(', '));
  if (s.declared) for (const k of BACKUP_SECTIONS) {
    const want = s.declared[k];
    if (typeof want === 'number' && want !== (s.counts[k] ?? 0)) throw bad(`The backup does not hold every row (${k}: ${s.counts[k] ?? 0} of ${want})`);
  }
}

/* ------------------------------------------------------------------ restoring */
/** where each section refers to an account (rewritten when an account is matched by e-mail) */
const USER_FIELDS: Partial<Record<BackupSection, string[]>> = {
  projects: ['ownerId', 'updatedBy'], versions: ['authorId'], shares: ['createdBy'], members: ['userId', 'addedBy'], userSettings: ['userId'], prefs: ['userId'],
  groupMembers: ['userId'], orgAssets: ['createdBy'], apiTokens: ['createdBy'], webhooks: ['createdBy'], blobs: ['createdBy'],
  projectGroups: ['addedBy'], pageLocks: ['updatedBy'],
};
/** Accounts are matched by id, or else by e-mail: restoring into a fresh server where the admin has
 *  just signed up keeps that account (its id) and gives it the backup's data. `local` finds the id of
 *  an account here by e-mail (lower-case keys). Rows are changed in place. */
export async function matchAccounts(section: BackupSection, rows: Record<string, unknown>[], renamed: Map<string, string>,
  local: (emails: string[]) => Promise<Map<string, string>>) {
  if (section === 'users') {
    const here = await local(rows.map((u) => String(u.email ?? '').toLowerCase()));
    for (const u of rows) {
      const id = here.get(String(u.email ?? '').toLowerCase());
      if (id && id !== u.id) { renamed.set(String(u.id), id); u.id = id; }
    }
    return;
  }
  const fields = USER_FIELDS[section];
  if (!fields || !renamed.size) return;
  for (const r of rows) for (const f of fields) { const v = r[f]; if (typeof v === 'string' && renamed.has(v)) r[f] = renamed.get(v); }
  // a page lock lists people
  if (section === 'pageLocks') for (const r of rows) if (Array.isArray(r.userIds)) r.userIds = r.userIds.map((v) => (typeof v === 'string' && renamed.get(v)) || v);
}

export interface RestoreResult { counts: BackupCounts; lockedUserIds: string[]; createdAt: number | null }
const isRow = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** what a row needs before it goes near the database */
const KEY_FIELD: Partial<Record<BackupSection, string>> = { users: 'id', groups: 'id', projects: 'id', versions: 'id', shares: 'id', orgAssets: 'id', blobs: 'key', apiTokens: 'id', webhooks: 'id' };

/** Restore from events, in one transaction of the store: everything or nothing. */
export async function restoreBackup(store: Store, events: AsyncIterable<BackupEvent> | Iterable<BackupEvent>): Promise<RestoreResult> {
  const w = await store.beginRestore();
  const counts: BackupCounts = {}, sections: string[] = [], lockedUserIds: string[] = [];
  let format: unknown, version: unknown, createdAt: number | null = null, declared: BackupCounts | null = null;
  let cur: BackupSection | null = null, batch: unknown[] = [];
  const header = () => { if (format !== 'isodraw-backup' || version !== 1) throw bad('This file is not an Iso Draw Studio backup'); };
  const flush = async () => { if (cur && batch.length) { const b = batch; batch = []; await w.rows(cur, b); } };
  try {
    for await (const e of events as AsyncIterable<BackupEvent>) {
      if (e.kind === 'meta') {
        if (e.key === 'format') format = e.value;
        else if (e.key === 'version') version = e.value;
        else if (e.key === 'createdAt' && typeof e.value === 'number') createdAt = e.value;
        else if (e.key === 'counts' && isRow(e.value)) declared = e.value as BackupCounts;
        else if (e.key === 'settings') { header(); if (isRow(e.value)) await w.settings(e.value); }
        continue;
      }
      header(); // our files say what they are before any row
      if (e.kind === 'section') { sections.push(e.section); continue; }
      const row = e.row, kf = KEY_FIELD[e.section];
      if (!isRow(row) || (kf && typeof row[kf] !== 'string')) throw bad(`The backup holds a damaged row (${e.section} #${(counts[e.section] ?? 0) + 1})`);
      if (e.section === 'users' && row.disabled === true) lockedUserIds.push(String(row.id));
      if (e.section !== cur) { await flush(); cur = e.section; }
      batch.push(row);
      counts[e.section] = (counts[e.section] ?? 0) + 1;
      if (batch.length >= BATCH[e.section]) await flush();
    }
    await flush();
    header();
    checkSummary({ format, version, createdAt, declared, counts, sections, bytes: 0 });
    const { renamed } = await w.commit();
    return { counts, lockedUserIds: lockedUserIds.map((id) => renamed[id] ?? id), createdAt };
  } catch (e) {
    await w.rollback().catch(() => undefined);
    throw e;
  }
}

/** The whole backup as one object — for tests and small tools; servers stream instead. */
export async function collectBackup(store: Store, createdAt: number): Promise<BackupDump> {
  const r = await store.openBackup();
  try {
    const d: Record<string, unknown> = { format: 'isodraw-backup', version: 1, createdAt, settings: r.settings ?? null };
    for (const s of BACKUP_SECTIONS) {
      const rows: unknown[] = [];
      for await (const b of r.rows(s)) for (const row of b) rows.push(JSON.parse(rowJson(row)));
      d[s] = rows;
    }
    return d as unknown as BackupDump;
  } finally { await r.close(); }
}

/** Background jobs an admin sets up in the panel (v1.21), all checked once a minute and run by one
 *  instance at a time (a cache counter per time slot is the lock):
 *  - automatic backups to a folder or S3, read back and checked, old ones removed;
 *  - LDAP clean-up: people whose directory entry is gone or disabled are locked and signed out;
 *  - alerts by e-mail / Teams / Slack when the database or the cache is down or slow, or errors pile up. */
import { createHash } from 'node:crypto';
import type { Cache } from './cache/types.js';
import type { BackupCounts, Store } from './store/types.js';
import { backupText, checkSummary, decodeUpload, gzipChunks, parseBackup, summarizeBackup } from './backup.js';
import type { Mailer } from './mail.js';
import { ldapReady, type AppSettings } from './settings.js';
import { ldapDirectoryStatus, explainLdapError } from './ldap.js';
import { backupName, folderTarget, s3Target, type BackupObject, type BackupTarget } from './backupStore.js';

export interface OpsDeps {
  store: Store; cache: Cache; mailer: Mailer;
  settings: () => Promise<AppSettings>;
  now: () => number;
  /** BACKUP_DIR (folder backups live under it) */
  backupDir: string;
  flush?: () => Promise<void>;
  signOutEverywhere: (userId: string, why?: 'admin' | 'locked') => Promise<void>;
  isEnvAdmin: (email: string) => boolean;
  appName: () => Promise<string>;
  publicUrl: string;
}

export interface BackupRun { at: number; ok: boolean; name?: string; size?: number; ms: number; where: string; verified?: boolean;
  counts?: { users: number; projects: number; versions: number }; removed?: number; error?: string; manual: boolean }
export interface LdapSyncRun { at: number; ok: boolean; checked: number; locked: { email: string; why: 'gone' | 'disabled' }[]; skipped?: string; error?: string; manual: boolean; dryRun: boolean }
export type AlertKey = 'db_down' | 'db_slow' | 'cache_down' | 'errors' | 'backup_failed';
export interface AlertState { key: AlertKey; firing: boolean; since: number; lastSent: number; detail: string }

const H = 3600e3;
/** start of the backup slot that holds `now`: atHour + k·everyHours (server local time) */
export function backupSlot(now: number, everyHours: number, atHour: number): number {
  const d = new Date(now); d.setHours(atHour, 0, 0, 0);
  let slot = d.getTime();
  if (everyHours <= 24) {
    while (slot > now) slot -= everyHours * H;
    while (slot + everyHours * H <= now) slot += everyHours * H;
    return slot;
  }
  const days = everyHours / 24;
  while (slot > now) slot -= 24 * H;
  // every N days, counted from a fixed day so every instance picks the same one
  const dayIdx = Math.floor((slot - new Date(slot).getTimezoneOffset() * 60e3) / (24 * H));
  slot -= (dayIdx % days) * 24 * H;
  return slot;
}

export function createOps(d: OpsDeps) {
  const { store, cache, mailer, settings, now } = d;
  let lastBackup: BackupRun | null = null;
  let lastLdap: LdapSyncRun | null = null;
  let lastBackupDoneAt: number | null = null; // newest backup in the target (read once at start)
  const alerts = new Map<AlertKey, AlertState & { hits: number; clears: number }>();
  const memo = async <T>(key: string, v?: T): Promise<T | null> => {
    if (v !== undefined) { await cache.set('ops:' + key, JSON.stringify(v), 30 * 86400).catch(() => undefined); return v; }
    try { const raw = await cache.get('ops:' + key); return raw ? JSON.parse(raw) as T : null; } catch { return null; }
  };
  /** one instance per slot: the first to count 1 does the work */
  const claim = async (key: string, ttl: number) => { try { return (await cache.incr('ops:lock:' + key, ttl)) === 1; } catch { return true; } };

  /* ------------------------------------------------------------ backups */
  const target = (s: AppSettings): BackupTarget => s.backup.target === 's3' ? s3Target(s.backup.s3) : folderTarget(d.backupDir, s.backup.folder);

  /** read a stored backup back as a stream: same bytes (SHA-256), unpacks, complete, rows as announced */
  async function verify(t: BackupTarget, name: string, sha?: string) {
    const { stream } = await t.read(name);
    const hash = createHash('sha256');
    let size = 0;
    const tapped = (async function* () { for await (const c of stream) { hash.update(c); size += c.length; yield c; } })();
    let sum;
    try { sum = await summarizeBackup(parseBackup(decodeUpload(tapped))); }
    catch (e) { throw new Error('The stored file is not a complete backup: ' + (e as Error).message); }
    if (sha && hash.digest('hex') !== sha) throw new Error('The stored file differs from what was written');
    checkSummary(sum);
    return { users: sum.counts.users ?? 0, projects: sum.counts.projects ?? 0, versions: sum.counts.versions ?? 0, size };
  }

  async function runBackup(manual: boolean): Promise<BackupRun> {
    const s = await settings();
    const at = now(), t0 = performance.now();
    let where = '';
    try {
      const t = target(s); where = t.where;
      await d.flush?.();
      // streamed: database snapshot → JSON → gzip → file / S3, a batch of rows at a time
      const reader = await store.openBackup();
      const written: BackupCounts = {};
      const name = backupName(at);
      let out;
      try { out = await t.write(name, gzipChunks(backupText(reader, at, written))); } finally { await reader.close(); }
      const counts = await verify(t, name, out.sha256);
      if (counts.users !== (written.users ?? 0) || counts.projects !== (written.projects ?? 0) || counts.versions !== (written.versions ?? 0)) throw new Error('The file read back does not hold every row');
      // keep the newest N
      const all = await t.list();
      let removed = 0;
      for (const old of all.slice(s.backup.keep)) { await t.remove(old.name).catch(() => undefined); removed++; }
      lastBackupDoneAt = at;
      lastBackup = { at, ok: true, name, size: out.size, ms: Math.round(performance.now() - t0), where, verified: true, counts: { users: counts.users, projects: counts.projects, versions: counts.versions }, removed, manual };
    } catch (e) {
      lastBackup = { at, ok: false, ms: Math.round(performance.now() - t0), where, error: (e as Error).message || 'Backup failed', manual };
    }
    await memo('backup:last', lastBackup);
    await store.addAudit({ at, actorId: null, actorEmail: null, action: lastBackup.ok ? 'backup.auto' : 'backup.auto_failed', target: lastBackup.name ?? null,
      detail: { where, manual, ...(lastBackup.error ? { error: lastBackup.error } : { size: lastBackup.size, removed: lastBackup.removed }) }, ip: null }).catch(() => undefined);
    return lastBackup;
  }

  async function backupTick() {
    const s = await settings();
    if (!s.backup.enabled) return;
    const slot = backupSlot(now(), s.backup.everyHours, s.backup.atHour);
    if (lastBackupDoneAt === null) {
      const remembered = await memo<BackupRun>('backup:last');
      lastBackupDoneAt = remembered?.ok ? remembered.at : 0;
      if (!lastBackupDoneAt) { try { lastBackupDoneAt = (await target(s).list())[0]?.at ?? 0; } catch { lastBackupDoneAt = 0; } }
    }
    if (lastBackupDoneAt >= slot) return;
    if (!(await claim('backup:' + slot, 2 * 86400))) { lastBackupDoneAt = slot; return; }
    await runBackup(false);
    if (!lastBackup?.ok) lastBackupDoneAt = slot; // a failure waits for the next slot (and raises an alert)
  }

  async function listBackups(): Promise<{ where: string; items: BackupObject[] }> {
    const t = target(await settings());
    return { where: t.where, items: await t.list() };
  }
  async function verifyBackup(name: string) {
    const t = target(await settings());
    try { return { ok: true, ...await verify(t, name) }; } catch (e) { return { ok: false, error: (e as Error).message }; }
  }
  async function fetchBackup(name: string) { return target(await settings()).read(name); }

  /* ------------------------------------------------------------ LDAP clean-up */
  async function runLdapSync(manual: boolean, dryRun = false): Promise<LdapSyncRun> {
    const s = await settings();
    const at = now();
    const base: LdapSyncRun = { at, ok: true, checked: 0, locked: [], manual, dryRun };
    try {
      if (!ldapReady(s)) return (lastLdap = { ...base, ok: false, error: 'LDAP sign-in is not set up' });
      const ids = await store.listIdentities('ldap');
      const status = await ldapDirectoryStatus(s.ldap, ids.map((x) => x.subject));
      const bad = ids.filter((x) => status.get(x.subject) && status.get(x.subject) !== 'ok');
      base.checked = ids.length;
      // a filter or base DN mistake would make everyone look gone: refuse to lock half the company
      if (bad.length >= 5 && bad.length > ids.length / 2)
        return (lastLdap = { ...base, ok: false, skipped: `${bad.length} of ${ids.length} accounts look gone — nothing was locked; check the base DN and the service account` });
      for (const x of bad) {
        const u = await store.getUserById(x.userId);
        if (!u || u.disabled || d.isEnvAdmin(u.email)) continue;
        const why = status.get(x.subject) === 'disabled' ? 'disabled' as const : 'gone' as const;
        base.locked.push({ email: u.email, why });
        if (dryRun) continue;
        await store.setUserFlags(u.id, { disabled: true });
        await d.signOutEverywhere(u.id, 'locked');
        await store.addAudit({ at, actorId: null, actorEmail: null, action: 'user.ldap_locked', target: u.email, detail: { why, dn: x.subject }, ip: null }).catch(() => undefined);
      }
      lastLdap = base;
    } catch (e) {
      lastLdap = { ...base, ok: false, error: explainLdapError(e, s.ldap) };
    }
    if (!dryRun) await memo('ldap:last', lastLdap);
    return lastLdap;
  }
  async function ldapTick() {
    const s = await settings();
    if (!s.ldap.deprovision || !ldapReady(s)) return;
    const slot = Math.floor(now() / (s.ldap.syncHours * H));
    if (!(await claim('ldap:' + slot, s.ldap.syncHours * 3600 + 600))) return;
    await runLdapSync(false);
  }

  /* ------------------------------------------------------------ alerts */
  const TITLE: Record<AlertKey, string> = {
    db_down: 'Database unreachable', db_slow: 'Database is slow', cache_down: 'Cache (Redis) unreachable',
    errors: 'Many errors', backup_failed: 'Automatic backup failed',
  };
  async function deliver(s: AppSettings, subject: string, text: string, tone: 'bad' | 'good' | 'test') {
    const errors: string[] = [];
    const app = await d.appName();
    for (const to of s.alerts.emails.split(/,\s*/).filter(Boolean)) {
      try { await mailer.send(to, `[${app}] ${subject}`, `${text}\n\n${d.publicUrl ? d.publicUrl + ' — ' : ''}Admin → System status`); } catch (e) { errors.push(`${to}: ${(e as Error).message}`); }
    }
    if (s.alerts.webhook) {
      try { await postWebhook(s.alerts.webhook, `${app}: ${subject}`, text, tone); } catch (e) { errors.push('webhook: ' + (e as Error).message); }
    }
    return errors;
  }

  async function check(): Promise<Partial<Record<AlertKey, string | null>>> {
    const s = await settings();
    const out: Partial<Record<AlertKey, string | null>> = {};
    const t0 = performance.now();
    let dbOk = false;
    try { dbOk = await store.ping(); } catch { dbOk = false; }
    const ms = Math.round(performance.now() - t0);
    out.db_down = dbOk ? null : 'The database did not answer';
    out.db_slow = dbOk && ms > s.alerts.dbSlowMs ? `A ping took ${ms} ms (limit ${s.alerts.dbSlowMs} ms)` : null;
    let cacheOk = false;
    try { cacheOk = await cache.ping(); } catch { cacheOk = false; }
    out.cache_down = cacheOk ? null : 'Redis did not answer';
    if (cacheOk) {
      const minute = Math.floor(now() / 60e3);
      let client = 0, server = 0;
      for (let i = 0; i < 10; i++) {
        client += Number(await cache.get('ops:err:c:' + (minute - i)).catch(() => 0)) || 0;
        server += Number(await cache.get('ops:err:s:' + (minute - i)).catch(() => 0)) || 0;
      }
      out.errors = client + server >= s.alerts.errorsPer10m ? `${client} browser errors and ${server} server errors in the last 10 minutes (limit ${s.alerts.errorsPer10m})` : null;
    }
    const lb = lastBackup ?? await memo<BackupRun>('backup:last');
    out.backup_failed = s.alerts.backupFailed && s.backup.enabled && lb && !lb.ok ? `${lb.error ?? 'failed'} (${new Date(lb.at).toISOString()})` : null;
    return out;
  }

  async function alertTick() {
    const s = await settings();
    if (!s.alerts.enabled || (!s.alerts.emails && !s.alerts.webhook)) return;
    const found = await check();
    for (const [key, detail] of Object.entries(found) as [AlertKey, string | null][]) {
      const st = alerts.get(key) ?? { key, firing: false, since: 0, lastSent: 0, detail: '', hits: 0, clears: 0 };
      alerts.set(key, st);
      if (detail) {
        st.hits++; st.clears = 0; st.detail = detail;
        // two checks in a row before anything is sent: one slow ping is not an incident
        const due = st.hits >= 2 && (!st.firing || now() - st.lastSent > s.alerts.cooldownMinutes * 60e3);
        if (due && await claim(`alert:${key}:${Math.floor(now() / (s.alerts.cooldownMinutes * 60e3))}`, s.alerts.cooldownMinutes * 60)) {
          if (!st.firing) st.since = now();
          st.firing = true; st.lastSent = now();
          await deliver(s, `⚠ ${TITLE[key]}`, `${TITLE[key]} — ${detail}\nSince ${new Date(st.since).toISOString()}`, 'bad');
        } else if (st.hits >= 2 && !st.firing) { st.firing = true; st.since = now(); st.lastSent = now(); }
      } else {
        st.hits = 0;
        if (st.firing && ++st.clears >= 2) {
          st.firing = false;
          if (await claim(`resolved:${key}:${st.since}`, 86400))
            await deliver(s, `✓ Resolved: ${TITLE[key]}`, `${TITLE[key]} is back to normal (it started ${new Date(st.since).toISOString()}).`, 'good');
        }
      }
    }
  }
  async function testAlert() {
    const s = await settings();
    if (!s.alerts.emails && !s.alerts.webhook) return { ok: false, errors: ['Add an e-mail address or a webhook first'] };
    const errors = await deliver(s, 'Test alert', 'This is a test from Admin → Alerts. If you can read it, alerts reach you.', 'test');
    return { ok: !errors.length, errors };
  }

  /* ------------------------------------------------------------ clock */
  let busy = false;
  const tick = async () => {
    if (busy) return; busy = true;
    try { await backupTick(); } catch (e) { console.error('[ops] backup', (e as Error).message); }
    try { await ldapTick(); } catch (e) { console.error('[ops] ldap', (e as Error).message); }
    try { await alertTick(); } catch (e) { console.error('[ops] alerts', (e as Error).message); }
    busy = false;
  };
  const timer = setInterval(() => { void tick(); }, 60_000);
  timer.unref?.();

  return {
    tick, runBackup, listBackups, verifyBackup, fetchBackup, runLdapSync, testAlert, check,
    lastBackup: async () => lastBackup ?? await memo<BackupRun>('backup:last'),
    lastLdap: async () => lastLdap ?? await memo<LdapSyncRun>('ldap:last'),
    alertStates: () => [...alerts.values()].map(({ key, firing, since, lastSent, detail }) => ({ key, firing, since, lastSent, detail })),
    /** a browser or server error happened (counted per minute for the error-spike alert) */
    countError(kind: 'c' | 's') { void cache.incr(`ops:err:${kind}:${Math.floor(now() / 60e3)}`, 900).catch(() => undefined); },
    stop() { clearInterval(timer); },
  };
}
export type Ops = ReturnType<typeof createOps>;

/** Teams (incoming webhook / Workflows), Slack or anything that takes {"text": …}. */
export async function postWebhook(url: string, title: string, text: string, tone: 'bad' | 'good' | 'test') {
  const host = new URL(url).host;
  let body: unknown;
  if (/\.webhook\.office\.com$|outlook\.office\.com$/.test(host)) {
    body = { '@type': 'MessageCard', '@context': 'https://schema.org/extensions', summary: title, themeColor: tone === 'bad' ? 'D7263D' : tone === 'good' ? '2F9E44' : '3D6FD6', title, text: text.replace(/\n/g, '<br>') };
  } else if (/logic\.azure\.com$|powerplatform\.com$|powerautomate/.test(host)) {
    body = { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: {
      $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
      body: [{ type: 'TextBlock', size: 'Medium', weight: 'Bolder', text: title, wrap: true }, { type: 'TextBlock', text, wrap: true }] } }] };
  } else body = { text: `*${title}*\n${text}` };
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`the webhook answered ${res.status}`);
}

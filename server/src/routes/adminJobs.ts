/** Admin routes for the background jobs (v1.21): automatic backups, LDAP clean-up, alerts. */
import type { Router, Ctx } from '../http.js';
import { HttpError, Streamed } from '../http.js';
import type { Ops } from '../ops.js';
import type { SecretsReport } from '../secrets.js';
import { BACKUP_NAME } from '../backupStore.js';

export interface JobsDeps {
  r: Router; ops: Ops;
  json: <T>(c: Ctx) => Promise<T>;
  needAdmin: (c: Ctx, perm?: 'read' | 'users' | 'admin') => Promise<{ id: string; email: string }>;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  secrets: () => SecretsReport;
  backupDir: string;
}

export function registerAdminJobs({ r, ops, json, needAdmin, audit, secrets, backupDir }: JobsDeps) {
  r.get('/api/admin/jobs', async (c) => {
    await needAdmin(c);
    return { backup: await ops.lastBackup(), ldap: await ops.lastLdap(), alerts: ops.alertStates(), secrets: secrets(), backupDir };
  });
  r.post('/api/admin/backups/run', async (c) => {
    await needAdmin(c);
    const run = await ops.runBackup(true);
    await audit(c, 'backup.run', run.name ?? null, { ok: run.ok, where: run.where, ...(run.error ? { error: run.error } : {}) });
    return run;
  });
  r.get('/api/admin/backups', async (c) => {
    await needAdmin(c);
    try { return { ok: true, ...await ops.listBackups() }; } catch (e) { return { ok: false, error: (e as Error).message, items: [] }; }
  });
  r.post('/api/admin/backups/verify', async (c) => {
    await needAdmin(c);
    const b = await json<{ name?: string }>(c);
    if (!b.name || !BACKUP_NAME.test(b.name)) throw new HttpError(400, 'Not a backup file name');
    return ops.verifyBackup(b.name);
  });
  r.get('/api/admin/backups/file/:name', async (c) => {
    await needAdmin(c, 'admin'); // the whole database
    if (!BACKUP_NAME.test(c.params.name)) throw new HttpError(400, 'Not a backup file name');
    const file = await ops.fetchBackup(c.params.name).catch(() => { throw new HttpError(404, 'No such backup'); });
    await audit(c, 'backup.download', c.params.name);
    return new Streamed(200, file.stream, { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${c.params.name}"`, ...(file.size ? { 'Content-Length': String(file.size) } : {}) });
  });
  r.post('/api/admin/ldap/sync', async (c) => {
    await needAdmin(c);
    const b = await json<{ dryRun?: boolean }>(c);
    const run = await ops.runLdapSync(true, !!b.dryRun);
    if (!b.dryRun) await audit(c, 'ldap.sync', null, { checked: run.checked, locked: run.locked.length, ...(run.error || run.skipped ? { problem: run.error ?? run.skipped } : {}) });
    return run;
  });
  r.post('/api/admin/alerts/test', async (c) => {
    await needAdmin(c);
    return ops.testAlert();
  });
  r.get('/api/admin/alerts/check', async (c) => {
    await needAdmin(c);
    return { now: await ops.check(), states: ops.alertStates() };
  });
}

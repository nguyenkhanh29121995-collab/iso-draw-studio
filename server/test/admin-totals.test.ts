/** v1.36: the admin overview's stored totals (migration 018) match a full count after every kind of
 *  change, including bulk ones, a guest becoming an account, the trash, and the folding of the
 *  delta rows. PostgreSQL only (TEST_DATABASE_URL). */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresStore } from '../src/store/postgres.js';

const pgAdmin = process.env.TEST_DATABASE_URL, dbName = 'isodraw_totals_' + Date.now().toString(36);
let store: PostgresStore, db: pg.Client;

before(async () => {
  if (!pgAdmin) return;
  const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`CREATE DATABASE ${dbName}`); await c.end();
  const u = new URL(pgAdmin); u.pathname = '/' + dbName;
  store = new PostgresStore(u.toString()); await store.migrate();
  db = new pg.Client({ connectionString: u.toString() }); await db.connect();
});
after(async () => {
  if (!pgAdmin) return;
  await db.end(); await store.close();
  const c = new pg.Client({ connectionString: pgAdmin }); await c.connect(); await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); await c.end();
});

const SIZE = 'COALESCE(data_bytes, octet_length(data::text))';
async function fullCount() {
  const r = (await db.query(`SELECT
    (SELECT COUNT(*) FROM users WHERE email NOT LIKE '%@guest.invalid')::int AS users, (SELECT COUNT(*) FROM users WHERE email LIKE '%@guest.invalid')::int AS guests,
    (SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL)::int AS projects, (SELECT COUNT(*) FROM projects WHERE deleted_at IS NOT NULL)::int AS trashed,
    COALESCE((SELECT SUM(${SIZE}) FROM projects), 0)::bigint AS pb, COALESCE((SELECT SUM(size) FROM blobs), 0)::bigint AS bb,
    COALESCE((SELECT SUM(${SIZE}) FROM project_versions), 0)::bigint AS vb, (SELECT COUNT(*) FROM sessions)::int AS sessions`)).rows[0];
  return { users: r.users, guests: r.guests, projects: r.projects, trashed: r.trashed, projectBytes: Number(r.pb), blobBytes: Number(r.bb), versionBytes: Number(r.vb), sessions: r.sessions };
}
async function stored() {
  const s = await (store as unknown as { adminStatsNow(): Promise<Record<string, number>> }).adminStatsNow();
  return { users: s.users, guests: s.guests, projects: s.projects, trashed: s.trashed, projectBytes: s.projectBytes, blobBytes: s.blobBytes, versionBytes: s.versionBytes, sessions: s.sessions };
}

test('stored totals follow every change', { skip: !pgAdmin && 'needs TEST_DATABASE_URL' }, async () => {
  (store as unknown as { lastRecount: number }).lastRecount = Date.now(); // read the stored rows, not a recount
  await db.query(`INSERT INTO users (id, email, name, password_hash) SELECT 'u' || g, 'u' || g || '@ex.vn', 'U' || g, 'x' FROM generate_series(1, 30) g`);
  await db.query(`INSERT INTO users (id, email, name, password_hash) VALUES ('g1', 'g1@guest.invalid', 'Guest', 'x'), ('g2', 'g2@guest.invalid', 'Guest', 'x')`);
  await db.query(`INSERT INTO projects (id, owner_id, name, data, data_bytes) SELECT 'p' || g, 'u' || (1 + g % 30), 'P' || g, '{"a":1}', 100 + g FROM generate_series(1, 40) g`);
  await db.query(`INSERT INTO projects (id, owner_id, name, data) VALUES ('old', 'u1', 'no size column', '{"pages":[1,2,3]}')`); // falls back to the JSON's length
  await db.query(`INSERT INTO project_versions (id, project_id, version, data, data_bytes) SELECT 'v' || g, 'p1', g, '{}', 1000 FROM generate_series(1, 12) g`);
  await db.query(`INSERT INTO blobs (key, mime, size, data) VALUES ('b1', 'image/png', 5000, ''), ('b2', 'image/png', 700, '')`);
  await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) SELECT 't' || g, 'u1', now() + interval '1 day' FROM generate_series(1, 5) g`);
  assert.deepEqual(await stored(), await fullCount());

  await db.query(`UPDATE users SET email = 'real@ex.vn' WHERE id = 'g1'`);                           // a guest signs up
  await db.query(`UPDATE projects SET deleted_at = now() WHERE id IN ('p1', 'p2', 'p3')`);             // to the trash
  await db.query(`UPDATE projects SET data_bytes = data_bytes + 50 WHERE owner_id = 'u5'`);            // saves (bulk)
  await db.query(`UPDATE projects SET deleted_at = NULL WHERE id = 'p2'`);                             // restored
  await db.query(`DELETE FROM projects WHERE id = 'p3'`);                                             // emptied from the trash (its versions go too)
  await db.query(`DELETE FROM project_versions WHERE version > 9`);
  await db.query(`UPDATE blobs SET size = 900 WHERE key = 'b2'`);
  await db.query(`DELETE FROM blobs WHERE key = 'b1'`);
  await db.query(`UPDATE sessions SET last_seen_at = now()`);                                          // changes nothing
  await db.query(`DELETE FROM sessions WHERE token_hash IN ('t1', 't2')`);
  await db.query(`DELETE FROM users WHERE id IN ('u30', 'g2')`);
  assert.deepEqual(await stored(), await fullCount());
  // a rolled-back change leaves no trace
  await db.query('BEGIN'); await db.query(`DELETE FROM projects`); await db.query('ROLLBACK');
  assert.deepEqual(await stored(), await fullCount());
});

test('folding and recounting keep the same totals', { skip: !pgAdmin && 'needs TEST_DATABASE_URL' }, async () => {
  for (let i = 0; i < 120; i++) await db.query(`UPDATE projects SET data_bytes = data_bytes + 1 WHERE id = 'p10'`);
  const before = (await db.query('SELECT COUNT(*)::int AS n FROM admin_totals')).rows[0].n;
  assert.ok(before > 100);
  await (store as unknown as { foldAdminTotals(r: boolean): Promise<void> }).foldAdminTotals(false);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM admin_totals')).rows[0].n, 8);
  assert.deepEqual(await stored(), await fullCount());
  // drift (a change made with the triggers off) is set right by the periodic recount
  await db.query(`ALTER TABLE blobs DISABLE TRIGGER USER`); await db.query(`INSERT INTO blobs (key, mime, size, data) VALUES ('b9', 'x', 12345, '')`); await db.query(`ALTER TABLE blobs ENABLE TRIGGER USER`);
  assert.notEqual((await stored()).blobBytes, (await fullCount()).blobBytes);
  (store as unknown as { lastRecount: number }).lastRecount = 0;
  assert.deepEqual(await stored(), await fullCount());
});

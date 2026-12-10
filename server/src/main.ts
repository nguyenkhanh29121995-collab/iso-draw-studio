import { createServer } from 'node:http';
import { createApp } from './app.js';
import { MemoryCache } from './cache/memory.js';
import { RedisCache } from './cache/redis.js';
import type { Cache } from './cache/types.js';
import { loadEnv } from './config.js';
import { MemoryStore } from './store/memory.js';
import { PostgresStore } from './store/postgres.js';
import type { Store } from './store/types.js';
import { attachPresence } from './presence.js';
import { createCollab } from './collab.js';
import { localBus, pgBus, redisBus } from './bus.js';
import { mergeSettings } from './settings.js';

const env = loadEnv();
const store: Store = env.store === 'postgres' ? new PostgresStore(env.databaseUrl!) : new MemoryStore();
const redisCache = env.cache === 'redis' ? new RedisCache(env.redisUrl!) : null;
const cache: Cache = redisCache ?? new MemoryCache();
// first requests after start-up should already find the cache (it still starts if Redis is down)
if (redisCache && !(await redisCache.ready(5000))) console.warn('[server] Redis not reachable yet — serving from the database until it is');
if (env.store === 'memory') console.warn('[server] STORE=memory — data is lost on restart. Set DATABASE_URL for PostgreSQL.');

await store.migrate();
// live co-editing rooms (Yjs): one per project someone has open, saved to the database a moment after each change
// messages between API processes: Redis when configured, otherwise PostgreSQL LISTEN/NOTIFY
const bus = env.redisUrl ? redisBus(env.redisUrl) : env.store === 'postgres' ? pgBus(env.databaseUrl!) : localBus();
env.app.adminBus = bus;
env.app.collab = createCollab(store, { bus });
let notifyPresence: (project: string, version: number, change?: { by: string; byId: string; label: string; at: number }) => void = () => undefined;
const server = createServer(createApp(store, cache, env.app, (project, version, change) => notifyPresence(project, version, change)));
const presence = attachPresence(server, store, env.app, bus);
notifyPresence = presence.publish;
env.app.presenceStats = presence.stats;
// request bodies are held to 60 s each by readBody(); the whole-request timeout is off so that a large
// backup can be uploaded to Admin → Backup (an admin-only route that streams it into the database)
server.requestTimeout = 0;
server.headersTimeout = 60_000;
server.listen(env.port, env.host, () => console.log(`[server] Iso Draw Studio API on http://${env.host}:${env.port}  (store=${env.store}, cache=${env.cache})`));

// housekeeping: expired sessions and old trash
let lastThin = 0;
const sweep = async () => {
  try {
    const s = await store.purgeExpiredSessions(Date.now());
    const lim = await store.getSettings().then((raw) => mergeSettings(raw).limits).catch(() => null);
    const t = await store.purgeTrash(Date.now() - (lim?.trashRetentionDays ?? env.app.trashDays) * 86400e3);
    const g = lim && lim.guestRetentionDays > 0 ? await store.purgeIdleGuests(Date.now() - lim.guestRetentionDays * 86400e3) : 0;
    if (g) console.log(`[server] purged ${g} idle guest accounts`);
    // v1.23: next months' audit partitions are made here too, and expired months are dropped whole
    const a = await store.maintainAudit(Date.now(), lim?.auditRetentionDays ?? 0);
    if (a.deleted) console.log(`[server] removed ${a.deleted} audit entries older than ${lim!.auditRetentionDays} days${a.droppedMonths ? ` (${a.droppedMonths} whole months)` : ''}`);
    // v1.23: projects nobody edits keep their history thinned too (once a day is plenty)
    if (lim?.versionsThin !== false && Date.now() - lastThin > 23 * 3600e3) {
      lastThin = Date.now();
      const v = await store.thinVersions({ now: Date.now() });
      if (v) console.log(`[server] thinned ${v} old automatic versions`);
    }
    if (s || t) console.log(`[server] swept ${s} sessions, ${t} trashed projects`);
  } catch (e) { console.error('[server] sweep failed', e); }
};
const timer = setInterval(sweep, 3600e3); timer.unref(); void sweep();

// v1.23: rows saved before sizes were stored get theirs, a small batch at a time (quota figures are
// right meanwhile, just slower to count)
void (async () => {
  let total = 0;
  try {
    for (;;) {
      const n = await store.backfillSizes(200);
      if (!n) break;
      total += n;
      await new Promise((r) => setTimeout(r, 25));
    }
    if (total) console.log(`[server] stored the size of ${total} diagrams and versions`);
  } catch (e) { console.error('[server] size backfill stopped', (e as Error).message); }
})();

const stop = async () => {
  console.log('[server] shutting down');
  server.close();
  await env.app.collab?.close().catch(() => undefined); // unsaved live edits reach the database first
  await bus.close().catch(() => undefined);
  await Promise.allSettled([store.close(), cache.close()]);
  process.exit(0);
};
process.on('SIGTERM', stop); process.on('SIGINT', stop);

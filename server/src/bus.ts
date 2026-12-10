/**
 * Messages between API processes (several instances behind one proxy): presence and live co-editing.
 *
 *  - REDIS_URL set → Redis pub/sub.
 *  - no Redis but PostgreSQL → LISTEN/NOTIFY on the database every instance already shares, so a
 *    multi-instance setup works without Redis too. NOTIFY payloads are capped (8000 bytes): callers
 *    check `maxBytes` and send larger things through the database instead (see collab.ts).
 *  - neither (in-memory store) → a single process: nothing to relay.
 *
 * Connections reconnect on their own; `onReconnect` lets callers catch up on what they may have missed.
 */
import pg from 'pg';
import { Redis } from 'ioredis';

export interface Bus {
  readonly kind: 'redis' | 'postgres' | 'local';
  /** largest message (characters of JSON) this bus carries */
  readonly maxBytes: number;
  publish(channel: string, message: string): void;
  subscribe(channel: string, onMessage: (message: string) => void): void;
  /** runs after the connection came back (messages sent meanwhile were lost) */
  onReconnect(fn: () => void): void;
  /** false while disconnected */
  ready(): boolean;
  close(): Promise<void>;
}

type Handlers = Map<string, Set<(message: string) => void>>;
const deliver = (handlers: Handlers, channel: string, message: string) => {
  for (const fn of handlers.get(channel) ?? []) { try { fn(message); } catch (e) { console.error('[bus] handler failed', (e as Error).message); } }
};

/** One process only: nothing to relay. */
export function localBus(): Bus {
  return { kind: 'local', maxBytes: Infinity, publish: () => undefined, subscribe: () => undefined, onReconnect: () => undefined, ready: () => true, close: async () => undefined };
}

export function redisBus(url: string): Bus {
  const handlers: Handlers = new Map(), reconnect = new Set<() => void>();
  const pub = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  const sub = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  let connectedOnce = false;
  sub.on('message', (channel: string, message: string) => deliver(handlers, channel, message));
  sub.on('ready', () => {
    if (handlers.size) void sub.subscribe(...handlers.keys()).catch(() => undefined);
    if (connectedOnce) for (const fn of reconnect) fn();
    connectedOnce = true;
  });
  sub.on('error', () => undefined); pub.on('error', () => undefined);
  void pub.connect().catch(() => undefined); void sub.connect().catch(() => undefined);
  return {
    kind: 'redis', maxBytes: 32 * 1024 * 1024,
    publish(channel, message) { if (pub.status === 'ready') void pub.publish(channel, message).catch(() => undefined); },
    subscribe(channel, fn) {
      const set = handlers.get(channel) ?? new Set();
      if (!handlers.has(channel)) { handlers.set(channel, set); if (sub.status === 'ready') void sub.subscribe(channel).catch(() => undefined); }
      set.add(fn);
    },
    onReconnect(fn) { reconnect.add(fn); },
    ready: () => pub.status === 'ready' && sub.status === 'ready',
    async close() { await Promise.allSettled([pub.quit(), sub.quit()]); }
  };
}

/** PostgreSQL LISTEN/NOTIFY. One dedicated connection listens; NOTIFY goes through a small pool. */
export function pgBus(connectionString: string): Bus {
  const handlers: Handlers = new Map(), reconnect = new Set<() => void>();
  const pool = new pg.Pool({ connectionString, max: 2, idleTimeoutMillis: 30_000 });
  pool.on('error', () => undefined);
  let listener: pg.Client | null = null, live = false, closed = false, connectedOnce = false, retry = 1000;
  const quote = (channel: string) => '"' + channel.replace(/"/g, '""') + '"';
  const connect = async () => {
    if (closed) return;
    const client = new pg.Client({ connectionString });
    client.on('notification', (n) => { if (n.payload !== undefined) deliver(handlers, n.channel, n.payload); });
    const lost = () => {
      if (listener !== client) return;
      listener = null; live = false;
      if (!closed) setTimeout(() => { void connect(); }, retry).unref?.();
      retry = Math.min(retry * 2, 30_000);
    };
    client.on('error', lost); client.on('end', lost);
    try {
      await client.connect();
      for (const channel of handlers.keys()) await client.query('LISTEN ' + quote(channel));
      listener = client; live = true; retry = 1000;
      if (connectedOnce) for (const fn of reconnect) fn();
      connectedOnce = true;
    } catch {
      void client.end().catch(() => undefined);
      if (!closed) setTimeout(() => { void connect(); }, retry).unref?.();
      retry = Math.min(retry * 2, 30_000);
    }
  };
  void connect();
  return {
    kind: 'postgres',
    // NOTIFY payloads must stay under 8000 bytes; JSON here is ASCII (base64 inside)
    maxBytes: 7800,
    publish(channel, message) {
      if (!live || message.length > 7800) return;
      void pool.query('SELECT pg_notify($1, $2)', [channel, message]).catch(() => undefined);
    },
    subscribe(channel, fn) {
      const set = handlers.get(channel) ?? new Set();
      if (!handlers.has(channel)) { handlers.set(channel, set); if (listener) void listener.query('LISTEN ' + quote(channel)).catch(() => undefined); }
      set.add(fn);
    },
    onReconnect(fn) { reconnect.add(fn); },
    ready: () => live,
    async close() { closed = true; live = false; await Promise.allSettled([listener?.end(), pool.end()]); }
  };
}

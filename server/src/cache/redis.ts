import { Redis } from 'ioredis';
import type { Cache } from './types.js';

/**
 * Redis adapter. Every call fails soft: when Redis is down the API keeps working from PostgreSQL
 * (cache misses), except rate limiting which then allows the request.
 */
export class RedisCache implements Cache {
  readonly kind = 'redis' as const;
  readonly r: Redis;
  /**
   * Invalidations that could not reach Redis (it was down or the connection was being re-made).
   * Reads fall back to the database meanwhile, but the stale entries are still in Redis when it
   * comes back — so they are deleted first thing on reconnect instead of living out their TTL.
   */
  private pending = new Set<string>();
  private pendingClear = false;
  constructor(url: string, private prefix = 'isodraw:') {
    this.r = new Redis(url, { lazyConnect: false, maxRetriesPerRequest: 1, enableOfflineQueue: false });
    this.r.on('error', (e) => console.error('[redis]', e.message));
    this.r.on('ready', () => { void this.replay(); });
  }
  private k(key: string) { return this.prefix + key; }
  /** resolves once connected (or after `ms`): the first requests after start-up then use the cache */
  ready(ms = 3000) {
    if (this.r.status === 'ready') return Promise.resolve(true);
    return new Promise<boolean>((done) => {
      const t = setTimeout(() => { this.r.off('ready', ok); done(false); }, ms);
      const ok = () => { clearTimeout(t); done(true); };
      this.r.once('ready', ok);
    });
  }
  private async replay() {
    if (this.pendingClear) { this.pendingClear = false; this.pending.clear(); await this.clear(); return; }
    if (!this.pending.size) return;
    const keys = [...this.pending]; this.pending.clear();
    try { for (let i = 0; i < keys.length; i += 500) await this.r.del(...keys.slice(i, i + 500)); }
    catch { for (const x of keys) this.pending.add(x); }
  }
  /** keys queued while offline; past 20 000 the whole prefix is cleared on reconnect instead */
  get pendingInvalidations() { return this.pendingClear ? Infinity : this.pending.size; }
  async get(key: string) { try { return await this.r.get(this.k(key)); } catch { return null; } }
  async set(key: string, value: string, ttl: number) { try { await this.r.set(this.k(key), value, 'EX', ttl); } catch { /* soft */ } }
  async del(...keys: string[]) {
    if (!keys.length) return;
    const full = keys.map((x) => this.k(x));
    try { await this.r.del(...full); } catch {
      if (this.pendingClear) return;
      for (const x of full) this.pending.add(x);
      if (this.pending.size > 20_000) { this.pending.clear(); this.pendingClear = true; }
    }
  }
  async incr(key: string, ttl: number) {
    try {
      const [[, n]] = (await this.r.multi().incr(this.k(key)).expire(this.k(key), ttl, 'NX').exec()) as [[unknown, number]];
      return n;
    } catch { return 0; }
  }
  /** Subscriber mode needs its own connection; opened on first subscribe. */
  private sub: Redis | null = null;
  private handlers = new Map<string, Set<(m: string) => void>>();
  async publish(channel: string, message: string) { try { await this.r.publish(this.k(channel), message); } catch { /* soft: other instances fall back to short cache TTLs */ } }
  async subscribe(channel: string, fn: (m: string) => void) {
    if (!this.sub) {
      this.sub = this.r.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });
      this.sub.on('error', (e) => console.error('[redis-sub]', e.message));
      this.sub.on('message', (ch: string, msg: string) => { for (const h of this.handlers.get(ch) ?? []) { try { h(msg); } catch (e) { console.error('[redis-sub] handler', e); } } });
    }
    const ch = this.k(channel);
    let set = this.handlers.get(ch);
    if (!set) { set = new Set(); this.handlers.set(ch, set); try { await this.sub.subscribe(ch); } catch (e) { console.error('[redis-sub] subscribe', (e as Error).message); } }
    set.add(fn);
    return () => { set!.delete(fn); };
  }
  async keys(prefix: string) {
    const out: string[] = [];
    try {
      let cursor = '0';
      do {
        const [next, found] = await this.r.scan(cursor, 'MATCH', this.k(prefix) + '*', 'COUNT', 200);
        cursor = next; for (const k of found) out.push(k.slice(this.prefix.length));
      } while (cursor !== '0' && out.length < 5000);
    } catch { /* soft: an empty list */ }
    return out;
  }
  /** SCAN + DEL under this app's prefix only: other data in a shared Redis stays. */
  async clear() {
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.r.scan(cursor, 'MATCH', this.prefix + '*', 'COUNT', 500);
        cursor = next;
        if (keys.length) await this.r.del(...keys);
      } while (cursor !== '0');
    } catch (e) { this.pendingClear = true; console.error('[redis] clear', (e as Error).message); }
  }
  async ping() { try { return (await this.r.ping()) === 'PONG'; } catch { return false; } }
  async close() { this.sub?.disconnect(); this.r.disconnect(); }
}

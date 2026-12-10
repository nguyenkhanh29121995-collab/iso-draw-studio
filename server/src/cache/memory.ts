import type { Cache } from './types.js';

/** Bounded in-memory cache (LRU by insertion order) with TTLs. */
export class MemoryCache implements Cache {
  readonly kind = 'memory' as const;
  private m = new Map<string, { v: string; exp: number }>();
  constructor(private max = 5000, private now = () => Date.now()) {}
  hits = 0; misses = 0;
  async get(k: string) {
    const e = this.m.get(k);
    if (!e || e.exp <= this.now()) { if (e) this.m.delete(k); this.misses++; return null; }
    this.m.delete(k); this.m.set(k, e); this.hits++; // refresh LRU position
    return e.v;
  }
  async set(k: string, v: string, ttl: number) {
    this.m.delete(k); this.m.set(k, { v, exp: this.now() + ttl * 1000 });
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value!);
  }
  async del(...keys: string[]) { for (const k of keys) this.m.delete(k); }
  async incr(k: string, ttl: number) {
    const e = this.m.get(k);
    if (!e || e.exp <= this.now()) { this.m.set(k, { v: '1', exp: this.now() + ttl * 1000 }); return 1; }
    e.v = String(Number(e.v) + 1); return Number(e.v);
  }
  private subs = new Map<string, Set<(m: string) => void>>();
  async publish(channel: string, message: string) { for (const fn of [...(this.subs.get(channel) ?? [])]) queueMicrotask(() => fn(message)); }
  async subscribe(channel: string, fn: (m: string) => void) {
    const set = this.subs.get(channel) ?? new Set(); set.add(fn); this.subs.set(channel, set);
    return () => { set.delete(fn); };
  }
  async keys(prefix: string) { const t = this.now(); return [...this.m].filter(([k, e]) => k.startsWith(prefix) && e.exp > t).map(([k]) => k); }
  async clear() { this.m.clear(); }
  async ping() { return true; }
  async close() { this.m.clear(); this.subs.clear(); }
}

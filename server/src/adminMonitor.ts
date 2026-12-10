/** Demand-driven monitoring. One serial collection per topic per process, not per browser.
 * REST and SSE share the same snapshots; slow queries run at their own cadence. */
export type MonitorFrame = { topic: string; at: number; data?: unknown; error?: string };
type Listener = (frame: MonitorFrame) => void;
type Topic = { interval: number; load: () => Promise<unknown>; frame?: MonitorFrame; pending?: Promise<MonitorFrame>; listeners: Set<Listener>; timer?: ReturnType<typeof setTimeout>; running?: boolean; urgent?: ReturnType<typeof setTimeout> };
export class AdminMonitor {
  private topics = new Map<string, Topic>();
  constructor(private clock = Date.now) {}
  register<T>(name: string, interval: number, load: () => Promise<T>): () => Promise<T> {
    if (this.topics.has(name)) throw new Error('Duplicate monitor topic: ' + name);
    this.topics.set(name, { interval, load, listeners: new Set() });
    return async () => {
      const f = await this.sample(name);
      if (f.error) throw new Error(f.error);
      return f.data as T;
    };
  }
  has(name: string) { return this.topics.has(name); }
  private sample(name: string): Promise<MonitorFrame> {
    const t = this.topics.get(name)!;
    if (t.pending) return t.pending;
    if (t.frame && this.clock() - t.frame.at < t.interval) return Promise.resolve(t.frame);
    t.pending = Promise.resolve().then(t.load).then(data => ({ topic: name, at: this.clock(), data }), () => ({ topic: name, at: this.clock(), error: 'Monitoring sample unavailable' }))
      .then(frame => { t.frame = frame; return frame; }).finally(() => { t.pending = undefined; });
    return t.pending;
  }
  private run(name: string, t: Topic) {
    if (t.running || !t.listeners.size) return;
    t.running = true;
    void this.sample(name).then(frame => {
      t.running = false;
      for (const fn of t.listeners) { try { fn(frame); } catch { /* one listener cannot stop collection */ } }
      if (t.listeners.size && !t.timer) {
        t.timer = setTimeout(() => { t.timer = undefined; this.run(name, t); }, Math.max(100, t.interval - (this.clock() - frame.at)));
        t.timer.unref?.();
      }
    });
  }
  /** Wake an active collector after a database write, at a bounded rate. No background
   * queries for topics without listeners. The ordinary timer remains a reconciliation path. */
  refreshSoon(name: string, minAge = 3000) {
    const t = this.topics.get(name);
    if (!t || !t.listeners.size || t.urgent) return;
    const run = () => {
      t.urgent = undefined;
      if (!t.listeners.size) return;
      if (t.running || t.pending) { t.urgent = setTimeout(run, minAge); t.urgent.unref?.(); return; }
      const age = this.clock() - (t.frame?.at ?? 0);
      if (t.frame && age < minAge) { t.urgent = setTimeout(run, minAge - age); t.urgent.unref?.(); return; }
      if (t.timer) { clearTimeout(t.timer); t.timer = undefined; }
      t.frame = undefined;
      this.run(name, t);
    };
    t.urgent = setTimeout(run, Math.max(0, minAge - (this.clock() - (t.frame?.at ?? 0)))); t.urgent.unref?.();
  }
  subscribe(name: string, fn: Listener): () => void {
    const t = this.topics.get(name);
    if (!t) throw new Error('Unknown monitor topic');
    t.listeners.add(fn);
    if (t.listeners.size === 1) this.run(name, t);
    else if (t.frame && !t.running) fn(t.frame);
    return () => {
      t.listeners.delete(fn);
      if (!t.listeners.size) { clearTimeout(t.timer); clearTimeout(t.urgent); t.timer = undefined; t.urgent = undefined; }
    };
  }
}
/** Reuse costly subqueries across different monitoring topics. Failures are not cached. */
export function sharedSample<T>(load: () => Promise<T>, ttl: number, clock = Date.now) {
  let hit: { data: T; at: number } | undefined, pending: Promise<T> | undefined;
  return () => {
    if (pending) return pending;
    if (hit && clock() - hit.at < ttl) return Promise.resolve(hit.data);
    pending = Promise.resolve().then(load).then(data => { hit = { data, at: clock() }; return data; }).finally(() => { pending = undefined; });
    return pending;
  };
}

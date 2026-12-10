/** v1.22 — several API servers behind one load balancer: each one writes a heartbeat to the shared
 *  cache every 10 s (what it runs, how busy it is, which live rooms it holds), so Admin → System
 *  status shows all of them, not only the one that answered. Room actions (save now, close) go out on
 *  the bus and the server that holds the room carries them out. */
import { hostname } from 'node:os';
import type { Cache } from './cache/types.js';
import type { Collab } from './collab.js';

export interface InstanceBeat {
  id: string; host: string; pid: number; version: string; node: string; startedAt: number; at: number;
  rss: number; heapUsed: number; heapTotal?: number; cpuPercent?: number; requests: number; errors5xx: number;
  presence: { rooms: number; connections: number } | null;
  rooms: ReturnType<Collab['roomList']>;
}
const KEY = 'inst:', TTL = 35;

export function startInstanceBeat(d: { cache: Cache; id: string; version: string; startedAt: number; now: () => number;
  collab?: () => Collab | undefined; presence?: () => { rooms: number; connections: number } | undefined; counters: () => { requests: number; errors5xx: number } }) {
  let lastCpu = process.cpuUsage(), lastTick = process.hrtime.bigint(), cpuPercent: number | undefined;
  const sampleCpu = () => {
    const tick = process.hrtime.bigint(), cpu = process.cpuUsage(), elapsedUs = Number(tick - lastTick) / 1000;
    if (elapsedUs >= 1000) cpuPercent = Math.max(0, (cpu.user - lastCpu.user + cpu.system - lastCpu.system) / elapsedUs * 100);
    lastCpu = cpu; lastTick = tick;
  };
  const beat = (): InstanceBeat => {
    const mem = process.memoryUsage();
    return { id: d.id, host: hostname(), pid: process.pid, version: d.version, node: process.version, startedAt: d.startedAt, at: d.now(),
      rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, cpuPercent, ...d.counters(), presence: d.presence?.() ?? null, rooms: (d.collab?.()?.roomList() ?? []).slice(0, 300) };
  };
  let writing = false;
  const write = async () => { if (writing) return; writing = true; try { sampleCpu(); await d.cache.set(KEY + d.id, JSON.stringify(beat()), TTL); } catch { /* next beat */ } finally { writing = false; } };
  void write();
  const timer = setInterval(() => { void write(); }, 3_000);
  timer.unref?.();
  // the server that holds a room acts on it
  void d.cache.subscribe('roomctl', (raw) => {
    try {
      const m = JSON.parse(raw) as { projectId: string; action: 'save' | 'close' };
      const collab = d.collab?.();
      if (!collab?.hasRoom(m.projectId)) return;
      if (m.action === 'save') void collab.flush(m.projectId).catch(() => undefined);
      else collab.dropProject(m.projectId);
    } catch { /* ignore */ }
  }).catch(() => undefined);
  return {
    now: beat,
    stop() { clearInterval(timer); void d.cache.del(KEY + d.id); },
  };
}

/** every server that wrote a heartbeat in the last ~35 s (this one included, fresh) */
export async function listInstances(cache: Cache, self: InstanceBeat): Promise<InstanceBeat[]> {
  const out = new Map<string, InstanceBeat>([[self.id, self]]);
  for (const raw of await Promise.all((await cache.keys(KEY)).filter(k => k !== KEY + self.id).map(k => cache.get(k)))) {
    if (!raw) continue;
    try { const b = JSON.parse(raw) as InstanceBeat; if (b.id && !out.has(b.id)) out.set(b.id, b); } catch { /* skip */ }
  }
  return [...out.values()].sort((a, b) => a.startedAt - b.startedAt);
}

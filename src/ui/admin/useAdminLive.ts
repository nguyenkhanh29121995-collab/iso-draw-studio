import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { BASE, adminCache } from '../../state/cloud';
import { useAdminPolling } from './useAdminPolling';

export type Topic = 'stats' | 'signins' | 'clientErrors' | 'health' | 'instances' | 'rooms' | 'storage';
export const DOMAINS = ['users','sessions','groups','projects','shares','audit','settings','history','org','ai','integrations','jobs','stats','signins','clientErrors','rooms'] as const;
export type Domain = typeof DOMAINS[number];
const prefixes: Record<Domain, string[]> = {
  users:['users'], sessions:['users'], groups:['groups','users'], projects:['projects','users','shares'], shares:['shares','projects'], audit:['audit'], settings:['settings','users'], history:['settings/history'], org:['org-assets'], ai:['ai','users'], integrations:['integrations','tokens','webhooks'], jobs:['jobs','backups','alerts'], stats:['stats'], signins:['signins'], clientErrors:['audit'], rooms:['rooms'],
};
function invalidate(domains: Domain[]) {
  const paths = domains.flatMap(d => prefixes[d]);
  for (const key of adminCache.keys()) if (paths.some(p => key === '/api/admin/' + p || key.startsWith('/api/admin/' + p + '?') || key.startsWith('/api/admin/' + p + '/'))) adminCache.delete(key);
}
type Frame = { topic: Topic; at: number; data?: unknown; error?: string };
export type LiveState = { frames: Partial<Record<Topic, Frame>>; revisions: Partial<Record<Domain, number>>; status: 'idle' | 'connecting' | 'live' | 'fallback' | 'denied' };
const empty: LiveState = { frames: {}, revisions: {}, status: 'idle' };
export const AdminLiveContext = createContext<LiveState>(empty);
/** One stream for the visible admin section. Reconnect receives current snapshots, not a replay. */
export function useAdminStream(topics: string, userId: string | null | undefined): LiveState {
  const [state, setState] = useState<LiveState>(empty);
  useEffect(() => {
    setState(s => ({ ...s, frames: {}, status: topics && userId ? 'connecting' : 'idle' }));
    if (!topics || !userId) return;
    let lastFallback = 0;
    const changed = (domains: Domain[]) => { if (stopped || !domains.length) return; invalidate(domains); setState(s => { const revisions = { ...s.revisions }; for (const d of domains) revisions[d] = (revisions[d] ?? 0) + 1; return { ...s, revisions }; }); };
    let source: EventSource | undefined, timer: ReturnType<typeof setInterval> | undefined, stopped = false, denied = false, last = 0;
    const close = () => { source?.close(); source = undefined; clearInterval(timer); timer = undefined; };
    const status = (v: LiveState['status']) => { if (!stopped) setState(s => s.status === v ? s : { ...s, status: v }); };
    const open = () => {
      if (stopped || denied || source || timer || document.visibilityState !== 'visible') return;
      if (typeof EventSource === 'undefined') { status('fallback'); changed([...DOMAINS]); timer = setInterval(() => changed([...DOMAINS]), 60000); return; }
      last = Date.now(); status('connecting');
      let es: EventSource;
      try { es = new EventSource(BASE + '/api/admin/live?topics=' + encodeURIComponent(topics), { withCredentials: true }); } catch { status('fallback'); changed([...DOMAINS]); timer = setInterval(() => changed([...DOMAINS]), 60000); return; }
      source = es;
      const alive = () => { if (source !== es || stopped) return; last = Date.now(); status('live'); };
      es.addEventListener('heartbeat', alive);
      es.addEventListener('sample', ev => {
        if (source !== es || stopped) return;
        try { const f = JSON.parse((ev as MessageEvent<string>).data) as Frame;
          if (!topics.split(',').includes(f.topic) || !Number.isFinite(f.at)) return;
          last = Date.now(); setState(s => ({ ...s, status: 'live', frames: { ...s.frames, [f.topic]: f.error ? { ...f, data: s.frames[f.topic]?.data } : f } }));
        } catch { /* malformed frame */ }
      });
      es.addEventListener('change', ev => {
        if (source !== es || stopped) return;
        try { const data = JSON.parse((ev as MessageEvent<string>).data) as { domains: Domain[] }; if (!Array.isArray(data.domains)) return; alive(); changed([...new Set(data.domains.filter(d => DOMAINS.includes(d)))]); } catch { /* malformed frame */ }
      });
      es.addEventListener('denied', () => { denied = true; close(); if (!stopped) setState(s => ({ ...s, frames: {}, status: 'denied' })); });
      es.onerror = () => { if (source === es) { status('fallback'); last = 0; } };
      timer = setInterval(() => { if (Date.now() - last > 25000) { status('fallback'); if (Date.now() - lastFallback > 60000) { lastFallback = Date.now(); changed([...DOMAINS]); } } }, 5000);
    };
    const visibility = () => { if (document.visibilityState === 'visible') open(); else { close(); if (!denied) status('idle'); } };
    document.addEventListener('visibilitychange', visibility); open();
    return () => { stopped = true; close(); document.removeEventListener('visibilitychange', visibility); };
  }, [topics, userId]);
  return state;
}
export function useAdminSample<T>(state: LiveState, topic: Topic, load: () => Promise<T>, enabled = true, fallbackInterval = 60000) {
  const fallback = useAdminPolling(load, enabled && state.status === 'fallback', fallbackInterval);
  const frame = state.frames[topic];
  const streamData = frame?.data as T | undefined;
  const useFallback = state.status === 'fallback' && fallback.at > (frame?.at ?? 0);
  return { data: !enabled || state.status === 'denied' ? null : useFallback ? fallback.data : streamData ?? fallback.data, at: useFallback ? fallback.at : frame?.at ?? fallback.at,
    error: state.status === 'denied' ? 'Monitoring access ended' : state.status === 'fallback' ? fallback.error || frame?.error || '' : frame?.error ?? '', status: state.status };
}
export function useAdminTopic<T>(topic: Topic, load: () => Promise<T>, enabled = true, fallbackInterval = 60000) {
  return useAdminSample(useContext(AdminLiveContext), topic, load, enabled, fallbackInterval);
}

/** Only changes to a requested domain trigger that list's effect. */
export function useAdminRevision(...domains: Domain[]) { const { revisions } = useContext(AdminLiveContext); return domains.map(d => revisions[d] ?? 0).join(':'); }

/** Serial, trailing refresh for a mounted list. No periodic requests in healthy SSE mode.
 * A burst during an in-flight read produces at most one subsequent read. */
export function useAdminReload(revision: string, load: () => Promise<unknown>, enabled = true) {
  const latest = useRef(load); latest.current = load;
  const state = useRef({ revision, pending: false, running: false, active: false, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  useEffect(() => {
    const s = state.current; s.active = enabled;
    return () => { s.active = false; s.pending = false; clearTimeout(s.timer); s.timer = undefined; };
  }, [enabled]);
  useEffect(() => {
    const s = state.current;
    if (s.revision === revision) return;
    s.revision = revision;
    if (!enabled) return;
    s.pending = true;
    const schedule = () => {
      if (!s.active || s.running || s.timer || !s.pending) return;
      s.timer = setTimeout(async () => {
        s.timer = undefined;
        if (!s.active || !s.pending) return;
        s.pending = false; s.running = true;
        try { await latest.current(); } catch { /* the list owns its error state */ }
        finally { s.running = false; schedule(); }
      }, 250);
    };
    schedule();
  }, [revision, enabled]);
}

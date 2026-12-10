/** Editor actions: auto layout (in a Web Worker). */
import { t } from '../../i18n';
import { type LayoutKind, runLayout } from '../../core/layout';
import { boundsOf, isNodeLocked, isNodeVisible, pageBounds } from '../../core/model';
import { applyPositions } from '../../core/ops';
import type { Id, Vec2 } from '../../core/types';
import { env, notify, page, pid, st } from './base';

/* ---------------------------------------------------------------- layout (worker) */

let worker: Worker | null = null, workerBroken = false;
type LayoutPayload = { boxes: Parameters<typeof runLayout>[0]; links: Parameters<typeof runLayout>[1]; opts: Parameters<typeof runLayout>[2] };
const layoutInline = (p: LayoutPayload): [Id, Vec2][] => [...runLayout(p.boxes, p.links, p.opts)];
/** Runs the layout in a Web Worker; falls back to the main thread if the worker cannot start or fails. */
async function layoutInWorker(payload: LayoutPayload): Promise<[Id, Vec2][]> {
  if (workerBroken || typeof Worker === 'undefined') return layoutInline(payload);
  try {
    worker ??= new Worker(new URL('../../workers/layout.worker.ts', import.meta.url), { type: 'module' });
    const w = worker;
    return await new Promise<[Id, Vec2][]>((res, rej) => {
      const timer = setTimeout(() => rej(Object.assign(new Error(t('Auto layout took too long and was stopped — try a smaller selection or another layout')), { timeout: true })), 30000);
      w.onmessage = (ev) => { clearTimeout(timer); res(ev.data as [Id, Vec2][]); };
      w.onerror = (ev) => { clearTimeout(timer); ev.preventDefault?.(); rej(new Error(ev.message || 'worker error')); };
      w.postMessage(payload);
    });
  } catch (e) {
    // A slow layout must not be retried on the main thread (that would freeze the app): stop it and report.
    if ((e as { timeout?: boolean }).timeout) { worker?.terminate(); worker = null; throw e; }
    console.warn('Layout worker unavailable, running on main thread:', e);
    workerBroken = true; worker?.terminate(); worker = null;
    return layoutInline(payload);
  }
}

export async function autoLayout(kind: LayoutKind = 'hierarchical', direction: 'LR' | 'TB' = 'LR') {
  const p = page(), sel = [...st().selection];
  // scope: selected container → its children; selection of 2+ → those; else top-level shapes
  const container = sel.length === 1 ? p.nodes.find((n) => n.id === sel[0] && (n.kind === 'container' || n.kind === 'swimlane')) : undefined;
  let scope = container ? p.nodes.filter((n) => n.parentId === container.id) : sel.length > 1 ? p.nodes.filter((n) => sel.includes(n.id)) : p.nodes.filter((n) => !n.parentId && n.kind !== 'text');
  scope = scope.filter((n) => !isNodeLocked(p, n) && isNodeVisible(p, n) && n.kind !== 'container' && n.kind !== 'swimlane');
  if (scope.length < 2) { notify(t('Need at least two shapes to lay out')); return; }
  const ids = new Set(scope.map((n) => n.id));
  // edges between descendants count for their top-level ancestors
  const owner = (id: Id): Id | undefined => { let n = p.nodes.find((x) => x.id === id); while (n && !ids.has(n.id)) n = n.parentId ? p.nodes.find((x) => x.id === n!.parentId) : undefined; return n?.id; };
  const links = p.edges.map((e) => ({ from: owner(e.source.nodeId)!, to: owner(e.target.nodeId)! })).filter((l) => l.from && l.to && l.from !== l.to);
  const boxes = scope.map((n) => ({ id: n.id, ...boundsOf(n) }));
  try {
    const pos = new Map(await layoutInWorker({ boxes, links, opts: { kind, direction } }));
    st().run(applyPositions(pid(), pos, `Layout: ${kind}`));
    env.renderer?.fitTo(pageBounds(page()));
  } catch (e) { notify((e as { timeout?: boolean }).timeout ? (e as Error).message : t('Layout failed') + ': ' + (e as Error).message); }
}

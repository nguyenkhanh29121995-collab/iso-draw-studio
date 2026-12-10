/** Editor actions: shared helpers (store accessors, the renderer slot, view centre, switched-off shapes). */
import { t } from '../../i18n';
import type { Vec2 } from '../../core/types';
import type { SceneRenderer } from '../../render/SceneRenderer';
import { currentPage, useEditor } from '../store';
import { shapeAllowed } from '../config';
import { shapeDef } from '../../core/shapes';
import { replaceDisallowed } from '../../core/shapeAccess';

/** v1.36: the template builders are downloaded when one is used (core/templateMeta has the list) */
export const templateById = async (id: string) => (await import('../../core/templates')).templateById(id);

export const env: { renderer: SceneRenderer | null } = { renderer: null };
export const st = () => useEditor.getState();
export const page = () => currentPage(st());
export const pid = () => st().pageId;
export const notify = (m: string) => st().notify(m);

export const t2 = t;

export function viewCenter(): Vec2 {
  const r = env.renderer;
  return r ? { x: r.view.x, y: r.view.y } : { x: 0, y: 0 };
}

/** Imported / template / pasted content may use shapes the admin switched off: swap those blocks for
 *  a plain shape (the server would refuse to save them) and say how many changed. */
export function allowedNodes<T extends { type: string; kind?: string }>(nodes: T[], tally?: { n: number }): T[] {
  const r = replaceDisallowed(nodes, shapeAllowed);
  if (tally) tally.n += r.changed; else if (r.changed) notifyReplaced(r.changed);
  return r.nodes;
}
export const notifyReplaced = (n: number) => notify(t('{n} block(s) used shapes turned off by the administrator and became a plain shape', { n }));

/** The admin turned this library shape off for this user (Admin → Shapes): say so instead of adding. */
export function shapeBlocked(type: string) {
  if (shapeAllowed(type)) return false;
  st().notify(t('“{name}” is turned off by the administrator', { name: t(shapeDef(type).name) }));
  return true;
}

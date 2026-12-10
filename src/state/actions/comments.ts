/** Editor actions: comments, shape links and sub-diagrams. */
import { t } from '../../i18n';
import { command, editDoc } from '../../core/history';
import { boundsOf, createPage } from '../../core/model';
import { addComment, commentPoint, addPage } from '../../core/ops';
import { linkedPageId, makeSubDiagram, pageLink } from '../../core/subdiagram';
import type { Id, Vec2 } from '../../core/types';
import { env, notify, page, pid, st, viewCenter } from './base';
import { selNodes } from './selection';

/* ---------------------------------------------------------------- comments */

/** Open the comment composer: at a point (comment tool) or on the selected shape (shortcut / menu). */
export function startComment(at?: Vec2, nodeId?: Id) {
  const p = page();
  if (!at) {
    const n = selNodes()[0];
    if (n) { const b = boundsOf(n); at = { x: b.x + b.width - 8, y: b.y + 8 }; nodeId = n.id; }
    else at = viewCenter();
  }
  if (nodeId && !p.nodes.some((n) => n.id === nodeId)) nodeId = undefined;
  if (!st().settings.showComments) st().setSettings({ showComments: true });
  st().set({ commentUi: { draft: { x: at.x, y: at.y, nodeId } } });
}
export function postComment(text: string) {
  const ui = st().commentUi; if (!ui || !('draft' in ui) || !text.trim()) return;
  const p = page(), node = ui.draft.nodeId ? p.nodes.find((n) => n.id === ui.draft.nodeId) : undefined;
  const { cmd, id } = addComment(pid(), { x: ui.draft.x, y: ui.draft.y, text: text.trim(), author: authorName() }, node);
  st().run(cmd);
  // the comment list sat next to Layers before v1.28: switch from Layers to it, but never away from the library
  st().set({ commentUi: { id }, ...(st().leftTab === 'layers' ? { leftTab: 'comments' as const } : {}) });
}
export const authorName = () => st().settings.author.trim() || 'Me';
export function focusComment(id: Id) {
  const p = page(), c = (p.comments ?? []).find((x) => x.id === id); if (!c) return;
  const at = commentPoint(p, c);
  env.renderer?.focus(at);
  st().set({ commentUi: { id } });
}

/* ------------------------------------------------------------ links & sub-diagrams */
/** Follow a shape link: "#page:" opens that page (remembering where we came from), web and mail links open outside. */
export function followLink(link: string | undefined) {
  if (!link) return;
  const target = linkedPageId(link, st().doc.pages);
  if (link.startsWith('#page:')) {
    if (!target) { notify(t('The linked page no longer exists')); return; }
    if (target === pid()) return;
    // Going to a page already on the trail (a sub-process's link back to the overview) climbs back up
    // the trail instead of adding to it, so the overview does not offer "Back to <sub-process>".
    const stack = st().pageBack, at = stack.lastIndexOf(target);
    const back = at >= 0 ? stack.slice(0, at) : [...stack, pid()].slice(-20);
    st().setPage(target); st().set({ pageBack: back });
    return;
  }
  if (/^(https?:\/\/|mailto:)/i.test(link)) window.open(link, '_blank', 'noopener,noreferrer');
}
/** Back to the page we followed a link from. */
export function pageBackOne() {
  const back = [...st().pageBack];
  let id = back.pop();
  while (id && !st().doc.pages.some((p) => p.id === id)) id = back.pop();
  st().set({ pageBack: back });
  if (id) st().setPage(id);
}
/** Fold the selected shapes into a new page and leave one linked block in their place. */
export function makeSubDiagramFromSelection(name?: string) {
  const ids = [...st().selection].filter((id) => page().nodes.some((n) => n.id === id));
  if (!ids.length) { notify(t('Select the shapes to move into a sub-diagram first')); return; }
  const title = (name ?? '').trim() || `${page().name} · ${t('detail')} ${st().doc.pages.length}`;
  const r = makeSubDiagram(pid(), ids, title);
  if (!st().run(r.cmd)) return;
  const res = r.result();
  if (res) { st().select([res.blockId]); notify(t('Sub-diagram created — Ctrl/⌘+click the block (or use “Open link”) to go inside')); }
}
/** Give a shape its own new, empty sub-diagram page and link it. */
export function linkToNewPage(nodeId: Id) {
  const n = page().nodes.find((x) => x.id === nodeId); if (!n) return;
  const p = createPage(n.text.title?.trim() || t('Sub-diagram'));
  const r = addPage(p, st().doc.pages.findIndex((x) => x.id === pid()) + 1);
  st().run(command('Link to new page', (doc) => {
    const withPage = r.cmd.apply(doc);
    return editDoc(withPage, (d) => {
      const i = d.pages.findIndex((x) => x.id === pid()); if (i < 0) return false;
      d.pages[i] = { ...d.pages[i], nodes: d.pages[i].nodes.map((x) => (x.id === nodeId ? { ...x, link: pageLink(p.id), style: { ...x.style, multiple: true } } : x)) };
    });
  }));
}

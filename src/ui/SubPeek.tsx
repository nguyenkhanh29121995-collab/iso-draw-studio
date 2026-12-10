/** Hover preview for blocks that open another page (sub-process / sub-diagram links):
 *  after a short pause a small card shows that page as a picture, its name and size, so people
 *  can look inside without leaving the overview. The canvas controller sends 'isodraw:peek'
 *  events while the mouse is over such a block (null when it is not). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
// v1.36: the SVG writer is downloaded the first time a card is shown (not at start-up)
let svgWriter: typeof import('../core/io/svg') | undefined;
const loadSvgWriter = () => import('../core/io/svg').then((m) => { svgWriter = m; });
import type { DiagramDocument, DiagramPage } from '../core/types';
import { useEditor } from '../state/store';
import { Icon } from './Icon';

interface PeekDetail { nodeId: string; pageId: string; x: number; y: number; tip?: string; touch?: boolean; link?: string }

const DELAY = 280;
/** Page objects are replaced on every change, so a WeakMap keyed by the page is an exact cache. */
const pictures = new WeakMap<DiagramPage, { light?: string; dark?: string }>();

function picture(page: DiagramPage, doc: DiagramDocument, dark: boolean): string | null {
  if (!page.nodes.length && !page.edges.length) return null;
  const hit = pictures.get(page) ?? {};
  const key = dark ? 'dark' : 'light';
  if (!hit[key]) {
    if (!svgWriter) return null;
    try {
      const { svg } = svgWriter.pageToSvg(page, doc, { padding: 18, dark });
      hit[key] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      pictures.set(page, hit);
    } catch { return null; }
  }
  return hit[key]!;
}

export function SubPeek() {
  const [shown, setShown] = useState<PeekDetail | null>(null);
  const pending = useRef<PeekDetail | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** after a click on the block the card stays away until the pointer leaves it */
  const muted = useRef<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [, setWriterReady] = useState(!!svgWriter);
  useEffect(() => { if (shown && !svgWriter) void loadSvgWriter().then(() => setWriterReady(true)); }, [shown]);

  useEffect(() => {
    const hide = () => { clearTimeout(timer.current); pending.current = null; setShown(null); };
    const onPeek = (e: Event) => {
      const d = (e as CustomEvent<PeekDetail | null>).detail;
      if (!d) { muted.current = null; hide(); return; }
      if (d.touch) { clearTimeout(timer.current); pending.current = null; muted.current = null; setShown(d); return; } // a tap: show now
      if (muted.current === d.nodeId) return;
      if (pending.current?.nodeId === d.nodeId) return; // same block: keep the first anchor point
      clearTimeout(timer.current);
      pending.current = d;
      setShown((cur) => (cur && cur.nodeId !== d.nodeId ? null : cur));
      timer.current = setTimeout(() => setShown(pending.current), DELAY);
    };
    const onDown = (e: PointerEvent) => {
      if (card.current?.contains(e.target as Node)) return; // pressing the card's own button
      if (pending.current) muted.current = pending.current.nodeId; hide();
    };
    const onLeave = () => { muted.current = null; hide(); };
    addEventListener('isodraw:peek', onPeek);
    addEventListener('pointerdown', onDown, true);
    addEventListener('wheel', hide, { capture: true, passive: true });
    // Alt / ⌥ (about to click the block open) or another modifier keeps the card; any other key hides it
    const onKey = (e: KeyboardEvent) => { if (!['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) hide(); };
    addEventListener('keydown', onKey, true);
    addEventListener('blur', onLeave);
    const host = document.querySelector('.stage');
    host?.addEventListener('pointerleave', onLeave);
    // hovering anything that is not the canvas itself (menus, handles, panels) hides it
    const onOver = (e: Event) => { if ((e.target as HTMLElement | null)?.tagName !== 'CANVAS') onLeave(); };
    host?.addEventListener('pointerover', onOver);
    return () => {
      clearTimeout(timer.current);
      removeEventListener('isodraw:peek', onPeek); removeEventListener('pointerdown', onDown, true);
      removeEventListener('wheel', hide, { capture: true } as EventListenerOptions); removeEventListener('keydown', onKey, true); removeEventListener('blur', onLeave);
      host?.removeEventListener('pointerleave', onLeave); host?.removeEventListener('pointerover', onOver);
    };
  }, []);

  const doc = useEditor((s) => s.doc);
  const dark = useEditor((s) => s.settings.theme === 'dark');
  const page = shown ? doc.pages.find((p) => p.id === shown.pageId) : undefined;
  const pageNo = page ? doc.pages.indexOf(page) + 1 : 0;

  // keep the card inside the window: right / below the pointer, flipped when there is no room
  useLayoutEffect(() => {
    if (!shown || !card.current) { setPos(null); return; }
    const w = card.current.offsetWidth, h = card.current.offsetHeight, gap = 18;
    let left = shown.x + gap, top = shown.y + gap;
    if (left + w > innerWidth - 8) left = Math.max(8, shown.x - gap - w);
    if (top + h > innerHeight - 8) top = Math.max(8, shown.y - gap - h);
    setPos({ left, top });
  }, [shown, page]);

  if (!shown || !page) return null;
  const src = picture(page, doc, dark);
  const shapes = page.nodes.filter((n) => n.kind !== 'group').length;
  return createPortal(<div ref={card} className={'sub-peek' + (pos ? ' on' : '') + (shown.touch ? ' touch' : '')} role={shown.touch ? 'dialog' : 'tooltip'} aria-live="polite"
    style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}>
    <div className="sub-peek-h">
      <span className="sub-peek-tag"><Icon name="layers" size={12} /> {t('Sub-process')}</span>
      <b title={page.name}>{t('Page')} {pageNo}: {page.name}</b>
    </div>
    <div className="sub-peek-pic">
      {src ? <img src={src} alt={t('Preview of {name}', { name: page.name })} draggable={false} /> : <span className="muted small">{t('This page is empty')}</span>}
    </div>
    <div className="sub-peek-f">
      <span>{shapes} {t('shapes')} · {page.edges.length} {t('connectors')}</span>
      {shown.touch
        ? <button type="button" className="btn sm primary" onClick={() => { const link = shown.link; setShown(null); if (link) void import('../state/actions').then((A) => A.followLink(link)); }}>{t('Open page')} ↗</button>
        : <span className="sub-peek-k">{t('Alt/⌥ + click to open')}</span>}
    </div>
  </div>, document.body);
}

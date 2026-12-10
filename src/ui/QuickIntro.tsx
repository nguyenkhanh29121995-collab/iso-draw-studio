/** v1.28 (C9): first visit — four short coach marks instead of the 20-chapter guide. Each step
 *  points at the real control (the first selector that is visible on this screen size). The full
 *  guide stays one click away (last step, the book button, ⋯ → Help). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { useEditor } from '../state/store';
import { useEscapeLayer } from './escape';

const STEPS: { sel: string[]; title: string; body: string }[] = [
  { sel: ['.rail'], title: 'Drawing tools', body: 'Select, shapes, text, connectors, pen, frame, image and comments. Hover a tool to see its shortcut.' },
  { sel: ['.lib', '.lib-toggle', '.mobile-bar button'], title: 'Shapes, Layers and Comments', body: 'Drag a shape onto the canvas or click it to add one. Layers and Comments are the tabs next to Shapes.' },
  { sel: ['.side', '.inspector-toggle', '.mobile-format'], title: 'Format panel', body: 'Colour, text, arrangement and data of what you select. Tabs that do not fit are under ⋯.' },
  { sel: ['.cta-split', '.topbar .rel .btn', '.topbar .rel .ib'], title: 'Present and share', body: 'Present shows the diagram full screen; ▾ holds the Timeline and Tour. Share invites people and exports files.' },
];

const visible = (el: Element | null): el is HTMLElement => {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
  return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
};
const anchorOf = (sel: string[]) => { for (const s of sel) { const el = [...document.querySelectorAll(s)].find(visible); if (el) return el as HTMLElement; } return null; };

export function QuickIntro() {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const done = () => { try { localStorage.setItem('isodraw.introDone', '1'); } catch { /* private */ } useEditor.getState().set({ dialog: null }); };
  useEscapeLayer(true, done, 60);
  useEffect(() => {
    const measure = () => { const el = anchorOf(STEPS[i].sel); setRect(el ? el.getBoundingClientRect() : null); };
    measure();
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, [i]);
  useLayoutEffect(() => {
    const c = card.current; if (!c) return;
    const w = c.offsetWidth, h = c.offsetHeight, gap = 14;
    if (!rect) { setPos({ left: (innerWidth - w) / 2, top: (innerHeight - h) / 2 }); return; }
    // right of the anchor, else left, else below, else above
    let left = rect.right + gap, top = rect.top + rect.height / 2 - h / 2;
    if (left + w > innerWidth - 8) { left = rect.left - gap - w; }
    if (left < 8) { left = rect.left + rect.width / 2 - w / 2; top = rect.bottom + gap; if (top + h > innerHeight - 8) top = rect.top - gap - h; }
    setPos({ left: Math.max(8, Math.min(innerWidth - w - 8, left)), top: Math.max(8, Math.min(innerHeight - h - 8, top)) });
    c.querySelector<HTMLElement>('.btn.primary')?.focus({ preventScroll: true });
  }, [rect, i]);
  const step = STEPS[i], last = i === STEPS.length - 1;
  const next = () => (last ? done() : setI(i + 1));
  return <div className="intro" role="dialog" aria-modal="true" aria-label={t('Quick introduction')}
    onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); next(); } else if (e.key === 'ArrowLeft' && i) { e.preventDefault(); setI(i - 1); } }}>
    {rect ? <div className="intro-spot" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }} /> : <div className="intro-dim" />}
    <div ref={card} className="intro-card" style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>
      <div className="intro-step muted small">{t('Step {n} of {total}', { n: i + 1, total: STEPS.length })}</div>
      <h3>{t(step.title)}</h3>
      <p>{t(step.body)}</p>
      {last && <button type="button" className="link small" onClick={() => { try { localStorage.setItem('isodraw.introDone', '1'); } catch { /* private */ } useEditor.getState().set({ dialog: 'guide' }); }}>{t('Open the full user guide')}</button>}
      <div className="intro-actions">
        <button type="button" className="btn sm" onClick={done}>{t('Skip')}</button>
        <span className="grow" />
        {i > 0 && <button type="button" className="btn sm" onClick={() => setI(i - 1)}>{t('Back')}</button>}
        <button type="button" className="btn sm primary" onClick={next}>{last ? t('Done') : t('Next')}</button>
      </div>
      <div className="intro-dots" aria-hidden="true">{STEPS.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</div>
    </div>
  </div>;
}

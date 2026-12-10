import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { boundsOf } from '../core/model';
import type { DiagramAction, DiagramNode } from '../core/types';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';
import { Icon } from './Icon';
import { SimPresentControls, useSimPresent } from './sim/SimPresent';

const st = () => useEditor.getState();

/**
 * Present / view mode. The document is never modified here: interactions only change
 * transient view state (highlight set, layer visibility override, flow, camera, page).
 */
export function PresentBar() {
  const present = useEditor((s) => s.present), doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), flow = useEditor((s) => s.settings.flow), mode = useEditor((s) => s.mode);
  const [touring, setTouring] = useState(false);
  const tourIdx = useRef(0);
  const flyStops = doc.tour ?? [];
  const [flyAt, setFlyAt] = useState(0);
  const [flyAuto, setFlyAuto] = useState(false);
  const flyGo = (i: number) => {
    if (!flyStops.length) return;
    const next = ((i % flyStops.length) + flyStops.length) % flyStops.length;
    setFlyAt(next); A.goTourStop(next);
  };
  const hiddenLayers = useRef(new Map<string, boolean>());
  // v1.29: a page with a step simulation plays it; its steps own ← → and Space on that page
  const simPage = useSimPresent();

  useEffect(() => {
    if (!present) { A.env.renderer?.stopAllShapeAnimations(); st().set({ highlight: new Set() }); restoreLayers(); return; }
    const onClick = (e: Event) => { const { id } = (e as CustomEvent<{ id: string }>).detail; const n = findWithActions(id); if (n) run(n, 'click'); else if (n === undefined) openLinkOf(id); };
    addEventListener('isodraw:present-click', onClick);
    let lastHover: string | undefined;
    const unsub = useEditor.subscribe((s) => { if (s.hover !== lastHover) { lastHover = s.hover; if (s.hover) { const n = findWithActions(s.hover); if (n) run(n, 'hover'); } } });
    return () => { removeEventListener('isodraw:present-click', onClick); unsub(); };
  }, [present]); // eslint-disable-line react-hooks/exhaustive-deps

  // guided tour: focus each shape that has a tooltip, in reading order
  useEffect(() => {
    if (!touring || !present) return;
    const p = currentPage(st());
    const stops = p.nodes.filter((n) => n.kind !== 'group' && (n.tooltip || n.text.title) && n.kind !== 'container').sort((a, b) => a.transform.y - b.transform.y || a.transform.x - b.transform.x);
    if (!stops.length) { setTouring(false); return; }
    const step = () => { const n = stops[tourIdx.current++ % stops.length]; const b = boundsOf(n); A.env.renderer?.focus({ x: b.x + b.width / 2, y: b.y + b.height / 2 }); st().set({ highlight: new Set([n.id]) }); };
    step(); const t = setInterval(step, 2600);
    return () => clearInterval(t);
  }, [touring, present, pageId]);

  // fly-through: auto-advance + arrow keys / Space
  useEffect(() => {
    if (!present || !flyAuto || flyStops.length < 2) return;
    const t = setInterval(() => flyGo(flyAt + 1), 4000);
    return () => clearInterval(t);
  }, [present, flyAuto, flyAt, flyStops.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!present || !flyStops.length || simPage) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); flyGo(flyAt + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); flyGo(flyAt - 1); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [present, flyAt, flyStops.length, simPage]); // eslint-disable-line react-hooks/exhaustive-deps

  function findWithActions(id: string): DiagramNode | null | undefined {
    const p = currentPage(st());
    let n = p.nodes.find((x) => x.id === id);
    while (n && !n.actions.length && n.parentId) n = p.nodes.find((x) => x.id === n!.parentId);
    if (!n) return undefined;
    return n.actions.length ? n : (p.nodes.find((x) => x.id === id)?.link ? undefined : null);
  }
  function openLinkOf(id: string) {
    const n = currentPage(st()).nodes.find((x) => x.id === id); if (!n?.link) return;
    if (n.link.startsWith('#page:')) { const pg = st().doc.pages.find((p) => p.name === n.link!.slice(6) || p.id === n.link!.slice(6)); if (pg) st().setPage(pg.id); }
    else if (/^https?:\/\//.test(n.link)) window.open(n.link, '_blank', 'noopener,noreferrer');
  }
  function run(n: DiagramNode, trigger: DiagramAction['trigger']) {
    for (const a of n.actions.filter((x) => x.trigger === trigger)) exec(n, a);
  }
  function targets(n: DiagramNode, a: DiagramAction): string[] {
    const p = currentPage(st());
    if (!a.target) return [n.id];
    if (a.target === 'tag:*') return p.nodes.filter((x) => x.tags.some((t) => n.tags.includes(t))).map((x) => x.id);
    return [a.target];
  }
  function exec(n: DiagramNode, a: DiagramAction) {
    const r = A.env.renderer;
    switch (a.type) {
      case 'highlight': { const ids = targets(n, a); const cur = st().highlight; const same = ids.every((i) => cur.has(i)) && cur.size === ids.length; st().set({ highlight: same ? new Set() : new Set(ids) }); break; }
      case 'focus': { const t = currentPage(st()).nodes.find((x) => x.id === targets(n, a)[0]); if (t && r) { const b = boundsOf(t); r.focus({ x: b.x + b.width / 2, y: b.y + b.height / 2 }); } break; }
      case 'pulse': if (r) for (const id of targets(n, a)) r.playShapeAnimation(id, currentPage(st()).nodes.find((node) => node.id === id)?.animation); break;
      case 'openLink': { const url = a.target ?? n.link; if (url && /^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener,noreferrer'); break; }
      case 'gotoPage': if (a.target && st().doc.pages.some((p) => p.id === a.target)) st().setPage(a.target); break;
      case 'toggleFlow': st().setSettings({ flow: !st().settings.flow }); break;
      case 'toggleLayer': if (a.target) toggleLayerTransient(a.target); break;
    }
  }
  /** Layer visibility in present mode is a view override, restored on exit (doc untouched). */
  function toggleLayerTransient(layerId: string) {
    const s = st(), p = currentPage(s); const l = p.layers.find((x) => x.id === layerId); if (!l) return;
    if (!hiddenLayers.current.has(p.id + '|' + layerId)) hiddenLayers.current.set(p.id + '|' + layerId, l.visible);
    const doc = { ...s.doc, pages: s.doc.pages.map((pg) => (pg.id !== p.id ? pg : { ...pg, layers: pg.layers.map((x) => (x.id === layerId ? { ...x, visible: !x.visible } : x)) })) };
    useEditor.setState({ doc });
  }
  function restoreLayers() {
    if (!hiddenLayers.current.size) return;
    const s = st();
    const doc = { ...s.doc, pages: s.doc.pages.map((pg) => ({ ...pg, layers: pg.layers.map((l) => { const k = pg.id + '|' + l.id; return hiddenLayers.current.has(k) ? { ...l, visible: hiddenLayers.current.get(k)! } : l; }) })) };
    hiddenLayers.current.clear(); useEditor.setState({ doc });
  }

  if (!present) return null;
  const i = doc.pages.findIndex((p) => p.id === pageId);
  return (
    <div className="present" role="toolbar" aria-label={t('Presentation controls')}>
      <button type="button" className="ib" aria-label={t('Previous page')} disabled={i === 0} onClick={() => A.gotoPage(-1)}><Icon name="chevronLeft" size={18} /></button>
      <span className="pp page-pp" title={doc.pages[i]?.name}>{i + 1} / {doc.pages.length} · {doc.pages[i]?.name}</span>
      <button type="button" className="ib" aria-label={t('Next page')} disabled={i === doc.pages.length - 1} onClick={() => A.gotoPage(1)}><Icon name="chevronRight" size={18} /></button>
      <span className="sep" />
      <SimPresentControls />
      <button type="button" className={'ib' + (flow ? ' on' : '')} aria-label={flow ? t('Pause flow') : t('Play flow')} onClick={() => st().setSettings({ flow: !flow })}><Icon name={flow ? 'pause' : 'play'} size={17} /></button>
      {flyStops.length > 0 && <>
        <button type="button" className="ib" aria-label={t('Previous tour stop')} onClick={() => flyGo(flyAt - 1)}><Icon name="chevronLeft" size={16} /></button>
        <button type="button" className="pp tour-pp" title={flyStops[flyAt]?.label} onClick={() => flyGo(flyAt)}>{flyAt + 1}/{flyStops.length} · {flyStops[flyAt]?.label ?? 'Tour'}</button>
        <button type="button" className="ib" aria-label={t('Next tour stop')} onClick={() => flyGo(flyAt + 1)}><Icon name="chevronRight" size={16} /></button>
        <button type="button" className={'ib' + (flyAuto ? ' on' : '')} aria-label={t('Auto-advance tour')} title={t('Auto-advance every 4s')} onClick={() => setFlyAuto(!flyAuto)}><Icon name="clock" size={16} /></button>
        <span className="sep" />
      </>}
      <button type="button" className={'ib' + (touring ? ' on' : '')} aria-label={t('Guided tour')} title={t('Guided tour')} onClick={() => { tourIdx.current = 0; setTouring(!touring); if (touring) st().set({ highlight: new Set() }); }}><Icon name="target" size={17} /></button>
      <button type="button" className="ib" aria-label={t('Reset view')} title={t('Reset view')} onClick={() => { st().set({ highlight: new Set() }); A.fit(); }}><Icon name="replay" size={17} /></button>
      <button type="button" className="btn sm" onClick={A.toggleMode}>{mode === '3d' ? '2D' : '3D'}</button>
      <button type="button" className="ib" aria-label={t('Fullscreen')} title={t('Fullscreen')} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => undefined); }}><Icon name="fullscreen" size={16} /></button>
      <span className="sep" />
      <button type="button" className="btn sm primary" onClick={() => { setTouring(false); st().set({ present: false }); }}>{t('Exit')} <kbd>{t('Esc')}</kbd></button>
    </div>
  );
}

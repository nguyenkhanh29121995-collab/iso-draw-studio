import { useFreezeGuard } from './freeze';
import { Select } from './Select';
import { useLiveData } from '../state/liveData';
import { EMBED, fullAppUrl } from '../state/embed';
import { SimEmbedControls } from './sim/SimPresent';
import { PHONE_LAYOUT } from './layout';
import { maintenanceActive, useServerConfig } from '../state/config';
import { useCloud, listCloud, openCloudProject, type CloudProject } from '../state/cloud';
import { untilText } from '../state/maintenance';
import { t } from '../i18n';
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { currentPage, useEditor } from '../state/store';
import { CanvasView } from './CanvasView';
import { Dialogs } from './DialogsLazy';
import { Icon } from './Icon';
import { RightPanel } from './Inspector';
import { LeftPanel, ToolRail } from './LeftSide';
import { PresentBar } from './PresentBar';
import { TopBar } from './TopBar';
import { ForcedPassword, InspectBanner } from './AccountExtras';

/** the DBML code panel of database pages (loaded with them) */
const DbmlPanel = lazy(() => import('./DbmlPanel').then((m) => ({ default: m.DbmlPanel })));

type Panel = 'left' | 'right';
const DEFAULT_WIDTHS = { left: 264, right: 330 };
function readWidths() {
  try { return { ...DEFAULT_WIDTHS, ...JSON.parse(localStorage.getItem('isodraw.panels') ?? '{}') }; }
  catch { return DEFAULT_WIDTHS; }
}

function clampPanelWidth(width: number) {
  return Math.max(190, Math.min(520, Math.floor(innerWidth * .35), width));
}

export function App() {
  const blocked = useCloud((s) => s.blocked);
  if (blocked) return <AccessDenied reason={blocked} />;
  return <EditorWorkspace />;
}
function AccessDenied({ reason }: { reason: string }) {
  const dialog = useEditor((s) => s.dialog);
  const locked = reason === 'locked' || reason === 'suspended';
  const title = locked ? t('Account locked') : reason === 'policy' ? t('Sign in required') : t('Session ended');
  return <main className="access-denied" role="main">
    <section className="access-denied-card" aria-labelledby="access-denied-title">
      <div className="access-denied-icon"><Icon name="lock" size={30} /></div>
      <h1 id="access-denied-title">{title}</h1>
      <p>{locked ? t('Your account was locked by an administrator') : reason === 'policy' ? t('Sign in with an authorized account to use the editor.') : reason === 'idle' ? t('You were signed out after a period of inactivity') : t('Your session is no longer valid. Sign in again.')}</p>
      <p className="muted small">{t('Editing and live synchronization are disabled.')}</p>
      {reason === 'suspended' && <p className="muted small" role="status">{t('Waiting for an administrator to enable your account. Access will restore automatically.')}</p>}
      <button type="button" className="btn primary" onClick={() => useEditor.getState().set({ dialog: 'account' })}>{t('Sign in')}</button>
    </section>
    {dialog === 'account' && <Dialogs />}
  </main>;
}
function EditorWorkspace() {
  useLiveData();
  const [widths, setWidths] = useState<Record<Panel, number>>(readWidths);
  const resizePanel = (panel: Panel, width: number) => {
    setWidths((prev) => prev[panel] === width ? prev : { ...prev, [panel]: width });
  };
  useEffect(() => {
    try { localStorage.setItem('isodraw.panels', JSON.stringify(widths)); } catch { /* storage unavailable */ }
  }, [widths]);
  const resizeHandle = (panel: Panel) => <PanelHandle panel={panel} width={widths[panel]} onResize={(width) => resizePanel(panel, width)} />;
  const present = useEditor((s) => s.present), leftOpen = useEditor((s) => s.leftOpen), theme = useEditor((s) => s.settings.theme);
  const dbPage = useEditor((s) => currentPage(s).dbml !== undefined), dbmlOpen = useEditor((s) => s.dbmlOpen);
  const readOnly = useEditor((s) => s.readOnly), rightOpen = useEditor((s) => s.rightOpen), roReason = useEditor((s) => s.readOnlyReason), inspecting = useEditor((s) => !!s.inspecting);
  // maintenance: the whole screen is frozen (every control disabled), see ui/freeze.ts
  const roomLocked = useEditor((s) => s.roomLocked);
  const swapSides = useEditor((s) => s.settings.panelSides === 'swapped');
  const frozen = readOnly && (!!roReason || roomLocked);
  useFreezeGuard(frozen, roomLocked && !roReason);
  const activeDialog = useEditor((s) => s.dialog);
  const staff = useCloud((s) => !!(s.user?.admin || s.user?.staff));
  const sheet = useEditor((s) => s.mobileSheet), selCount = useEditor((s) => s.selection.size), set = useEditor((s) => s.set);
  const leftTab = useEditor((s) => s.leftTab);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  // v1.39 — phones: the timeline and the simulation panel open under a sheet (Shapes, Layers, Format) that
  // is already up, so they seemed not to open. Opening one puts the sheet away.
  useEffect(() => useEditor.subscribe((s, prev) => {
    if (((s.timelineOpen && !prev.timelineOpen) || (s.simOpen && !prev.simOpen)) && (s.leftOpen || s.mobileSheet) && matchMedia(PHONE_LAYOUT).matches) s.set({ leftOpen: false, mobileSheet: null });
  }), []);
  // Tablets and unfolded foldables: the panels float over the canvas, and both at once leave almost no
  // drawing visible. v1.28 (C5): laptops below 1440 px do the same unless Settings → "One side panel
  // on narrow screens" is off. Keep only the panel opened last.
  useEffect(() => {
    // phones: start on the drawing, not under a sheet left open on another device (UI state is
    // synced with the account)
    if (matchMedia(PHONE_LAYOUT).matches) { const s = useEditor.getState(); if (s.leftOpen || s.mobileSheet) s.set({ leftOpen: false, mobileSheet: null }); }
    const tablet = matchMedia('(min-width: 761px) and (max-width: 1080px)');
    const narrow = matchMedia('(min-width: 761px) and (max-width: 1439px)');
    const applies = (s = useEditor.getState()) => tablet.matches || (narrow.matches && s.settings.onePanel !== false);
    // both open (first visit, or the window just got narrower): tablets keep Format as before; laptops keep
    // the shape library unless something is selected — a new diagram starts by adding shapes
    const settle = () => { const s = useEditor.getState(); if (applies(s) && s.leftOpen && s.rightOpen) s.set(tablet.matches || s.selection.size ? { leftOpen: false } : { rightOpen: false }); };
    settle();
    tablet.addEventListener?.('change', settle); narrow.addEventListener?.('change', settle);
    const unsub = useEditor.subscribe((s, prev) => {
      if (!applies(s) || !(s.leftOpen && s.rightOpen)) return;
      if (!prev.leftOpen) s.set({ rightOpen: false });
      else if (!prev.rightOpen) s.set({ leftOpen: false });
      else s.set({ leftOpen: false }); // the setting was just switched on
    });
    return () => { unsub(); tablet.removeEventListener?.('change', settle); narrow.removeEventListener?.('change', settle); };
  }, []);
  // phones: open the inspector sheet automatically when something gets selected (not while the
  // layers or comments sheet is being browsed)
  useEffect(() => { if (matchMedia(PHONE_LAYOUT).matches && selCount && !sheet && rightOpen && !useEditor.getState().leftOpen) set({ mobileSheet: 'inspector' }); }, [selCount]); // eslint-disable-line react-hooks/exhaustive-deps
  if (EMBED) return <div className="app embed">
    <EmbedBar />
    <main className="work"><CanvasView /></main>
    <Dialogs />
  </div>;
  return (
    <div className={'app' + (present ? ' presenting' : '') + (leftOpen ? '' : ' no-lib') + (readOnly && !present ? ' ro' : '') + (frozen ? ' frozen' : '')} aria-busy={frozen || undefined}>
      {!present && <TopBar />}
      {!present && <Announcement />}
      {!present && <MaintenanceBanner />}
      <InspectBanner />
      {roomLocked && !present && <RoomLockBanner canNavigate={!roReason} staff={staff} />}
      {readOnly && !present && !roReason && !roomLocked && !inspecting && <div className="ro-banner" role="status"><Icon name="eye" size={15} /> {t('View only — this diagram was shared with you for viewing.')} <button type="button" className="link" onClick={() => set({ dialog: 'projects' })}>{t('Open my projects')}</button></div>}
      <main className={'work' + (leftOpen && !present ? ' has-left' : '') + (rightOpen && !present ? ' has-right' : '') + (swapSides ? ' swap-sides' : '')} style={{ "--lib-w": widths.left + "px", "--side-w": widths.right + "px" } as CSSProperties}>
        {!present && <ToolRail />}
        {!present && leftOpen && <><LeftPanel />{resizeHandle("left")}</>}
        {!present && dbPage && dbmlOpen && <Suspense fallback={null}><DbmlPanel /></Suspense>}
        {!present && dbPage && !dbmlOpen && <button type="button" className="btn sm dbml-reopen" onClick={() => set({ dbmlOpen: true })} title={t('Show the DBML code of this database page')}><Icon name="code" size={14} /> DBML</button>}
        <CanvasView />
        {!present && <>{rightOpen && resizeHandle("right")}<RightPanel /></>}
      </main>
      {!present && (
        <nav className="mobile-bar" aria-label={t('Panels')}>
          <button type="button" className={leftOpen && leftTab === 'shapes' ? 'on' : ''} onClick={() => set({ leftOpen: !(leftOpen && leftTab === 'shapes'), leftTab: 'shapes', mobileSheet: null })}><Icon name="cube" size={18} /><span>{t('Shapes')}</span></button>
          <button type="button" className={'mobile-format' + (sheet === 'inspector' ? ' on' : '')} onClick={() => set({ mobileSheet: sheet === 'inspector' ? null : 'inspector', leftOpen: false, rightOpen: true })}><Icon name="sliders" size={18} /><span>{t('Format')}</span></button>
          <button type="button" className={leftOpen && leftTab === 'layers' ? 'on' : ''} onClick={() => set({ leftOpen: !(leftOpen && leftTab === 'layers'), leftTab: 'layers', mobileSheet: null })}><Icon name="layers" size={18} /><span>{t('Layers')}</span></button>
          {useServerConfig.getState().features.present && <button type="button" onClick={() => set({ present: true, selection: new Set(), mobileSheet: null })}><Icon name="play" size={18} /><span>{t('Present')}</span></button>}
        </nav>
      )}
      <PresentBar />
      <div className={roomLocked && !roReason && staff && activeDialog === 'admin' ? "frz-ok room-admin-dialog" : "room-admin-dialog"}><Dialogs /></div>
      <ForcedPassword />
    </div>
  );
}

function RoomLockBanner({ canNavigate, staff }: { canNavigate: boolean; staff: boolean }) {
  const id = useEditor(s => s.doc.id);
  const signedIn = useCloud(s => s.status === 'signedIn');
  const [projects, setProjects] = useState<CloudProject[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [target, setTarget] = useState('');
  useEffect(() => { setProjects(null); setTarget(''); setError(''); }, [id]);
  const show = async () => {
    if (projects) { setProjects(null); return; }
    setLoading(true); setError('');
    try { setProjects((await listCloud()).filter(p => p.id !== id)); } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  };
  return <div className="announce maint warn room-lock-banner" role="status">
    <Icon name="lock" size={15} />
    <span><b>{t('Room locked — read only')}</b> — {t('Editing is disabled until an administrator enables this room.')}</span>
    {canNavigate && signedIn && <div className="frz-ok room-lock-nav">
      <button type="button" className="btn xs" disabled={loading} onClick={() => void show()}>{t('Open my projects')}</button>
      {staff && <button type="button" className="btn xs" onClick={() => useEditor.getState().set({ dialog: 'admin' })}>{t('Admin panel')}</button>}
      {projects && <><Select aria-label={t('Project')} value={target} onChange={e => setTarget(e.target.value)}><option value="">{t('Project')}</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Select><button type="button" className="btn xs" disabled={!target || loading} onClick={async () => { setLoading(true); setError(''); try { await openCloudProject(target); } catch(e) { setError((e as Error).message); } finally { setLoading(false); } }}>{t('Open')}</button></>}
      {error && <span className="err small">{error}</span>}
    </div>}
  </div>;
}

/** The only chrome of the embedded viewer: name + "open in the app". */
function EmbedBar() {
  const name = useEditor((s) => s.doc.name), app = useServerConfig((s) => s.branding.appName);
  return <header className="embed-bar">
    <b title={name}>{name}</b>
    <span className="grow" />
    <SimEmbedControls />
    <a className="btn sm" href={fullAppUrl()} target="_blank" rel="noopener">{t('Open in {app}', { app: app || 'Iso Draw Studio' })} ↗</a>
  </header>;
}

function PanelHandle({ panel, width, onResize }: { panel: Panel; width: number; onResize: (width: number) => void }) {
  // v1.34: with the side panels swapped, the left panel sits on the right: dragging left widens it
  const swapped = useEditor((s) => s.settings.panelSides === 'swapped') && typeof matchMedia !== 'undefined' && matchMedia('(min-width: 1081px)').matches;
  const direction = (panel === 'left') !== swapped ? 1 : -1;
  const drag = useRef<{ id: number; startX: number; width: number } | null>(null);
  const previewWidth = (clientX: number) => drag.current
    ? clampPanelWidth(drag.current.width + (clientX - drag.current.startX) * direction) : width;
  const finish = (e: PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (drag.current?.id !== e.pointerId) return;
    const next = previewWidth(e.clientX);
    drag.current = null;
    e.currentTarget.classList.remove('resizing');
    e.currentTarget.style.removeProperty('--panel-resize-offset');
    if (commit) onResize(next);
  };
  return <div className="panel-divider" data-panel={panel} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t(panel === 'left' ? 'Resize the left panel' : 'Resize the format panel')} aria-valuenow={width}
    onPointerDown={(e) => {
      if (e.button !== 0 || drag.current) return;
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      drag.current = { id: e.pointerId, startX: e.clientX, width };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.classList.add('resizing');
    }}
    onPointerMove={(e) => {
      if (drag.current?.id !== e.pointerId) return;
      const offset = (previewWidth(e.clientX) - drag.current.width) * direction;
      e.currentTarget.style.setProperty('--panel-resize-offset', `${offset}px`);
    }}
    onPointerUp={(e) => finish(e, true)}
    onPointerCancel={(e) => finish(e, false)}
    onLostPointerCapture={(e) => finish(e, false)}
    onKeyDown={(e) => {
      if (e.key === 'Escape' && drag.current) {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.releasePointerCapture(drag.current.id);
        return;
      }
      if (drag.current || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      e.stopPropagation();
      onResize(clampPanelWidth(width + (e.key === 'ArrowRight' ? 12 : -12) * direction));
    }} />;
}

/** Planned maintenance: a countdown before it starts, a read-only notice while it runs. */
function MaintenanceBanner() {
  const m = useServerConfig((s) => s.maintenance);
  const admin = useCloud((c) => !!c.user?.admin);
  const [now, setNow] = useState(Date.now());
  const [hidden, setHidden] = useState('');
  useEffect(() => { if (!m.enabled) return; const i = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(i); }, [m.enabled]);
  if (!m.enabled) return null;
  const running = maintenanceActive(m, now);
  const planned = !running && m.startsAt > now;
  if (!running && !planned) return null;
  const key = `${m.startsAt}:${m.message}`;
  if (planned && hidden === key) return null;
  const until = m.endsAt ? new Date(m.endsAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '';
  return (
    <div className={'announce maint' + (running ? ' warn' : '')} role="status">
      <Icon name="wrench" size={15} />
      <span>
        {running
          ? <><b>{t('Maintenance in progress')}</b> — {admin ? t('you are an admin and can keep editing; everyone else can only read.') : t('you can open and read diagrams, but changes cannot be saved right now.')}{until ? ' ' + t('Expected back at {time}.', { time: until }) : ''}</>
          : <><b>{t('Planned maintenance {when}', { when: untilText(m.startsAt - now) })}</b> ({new Date(m.startsAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}{until ? ' – ' + until : ''}) — {t('diagrams will be read-only for a while.')}</>}
        {m.message && <> {m.message}</>}
      </span>
      {planned && <button type="button" className="ib xs" aria-label={t('Dismiss')} onClick={() => setHidden(key)}>×</button>}
    </div>
  );
}

/** Admin-set banner shown to every user (Admin panel → Giao diện). */
function Announcement() {
  const text = useServerConfig((s) => s.branding.announcement);
  const tone = useServerConfig((s) => s.branding.announcementTone);
  const dismissed = useServerConfig((s) => s.dismissedAnnouncement);
  const closable = useServerConfig((s) => s.branding.announcementDismissible !== false);
  if (!text || (closable && dismissed === text)) return null;
  return (
    <div className={'announce' + (tone === 'warn' ? ' warn' : '')} role="status">
      <span>{text}{useServerConfig.getState().branding.announcementLink && <> <a href={useServerConfig.getState().branding.announcementLink} target="_blank" rel="noreferrer">{t('Learn more')}</a></>}</span>
      {closable && <button type="button" className="ib xs" aria-label={t('Dismiss')} onClick={() => useServerConfig.setState({ dismissedAnnouncement: text })}>×</button>}
    </div>
  );
}

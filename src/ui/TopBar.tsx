import { useEscapeLayer } from './escape';
import { useEffect, useRef, useState } from 'react';
import { NotificationBell } from './Notifications';
import { prettyKeys } from '../core/shortcuts';
import * as A from '../state/actions';
import { registry, runCommand } from '../state/commands';
import { listProjects } from '../state/persistence';
import { listCloud, openCloudProject, serverText, useCloud } from '../state/cloud';
import { useEditor } from '../state/store';
import { t } from '../i18n';
import { useServerConfig } from '../state/config';
import { IconButton, Seg } from './controls';
import { Icon } from './Icon';
import { CloudChip } from './CloudChip';
import { PresenceChip } from './Presence';
import { AiChip } from './AiActivity';
import { BrandLogo } from './AccountExtras';
import { PopMenu, ariaKeys } from './PopMenu';

/** A row of Project ▸ Recent; `cloudOnly`: on the server, not stored in this browser yet */
interface RecentProject { id: string; name: string; updatedAt: number; cloudOnly?: boolean }

const kb = (id: string) => { const k = registry.keysFor(id); return k ? ` (${prettyKeys(k)})` : ''; };
/** v1.28 (C7): menus show shortcuts the same way everywhere (no parentheses) */
const keys = (id: string) => { const k = registry.keysFor(id); return k ? prettyKeys(k) : undefined; };

export function TopBar() {
  const doc = useEditor((s) => s.doc), saveState = useEditor((s) => s.saveState), mode = useEditor((s) => s.mode);
  const readOnly = useEditor((s) => s.readOnly);
  const fpsMeter = useEditor((s) => s.settings.fpsMeter);
  const canUndo = useEditor((s) => s.canUndo), canRedo = useEditor((s) => s.canRedo), undoLabel = useEditor((s) => s.undoLabel), redoLabel = useEditor((s) => s.redoLabel);
  const set = useEditor((s) => s.set), selCount = useEditor((s) => s.selection.size);
  const [menu, setMenu] = useState<null | 'project' | 'more' | 'share'>(null);
  // v1.28 (C6/C7): Present ▾ holds the timeline and tour; ⋯ keeps rarely used groups folded
  const [presentMenu, setPresentMenu] = useState<HTMLElement | null>(null);
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  const timelineOpen = useEditor((s) => s.timelineOpen), simOpen = useEditor((s) => s.simOpen), layersOn = useEditor((s) => s.leftOpen && s.leftTab === 'layers');
  const group = (id: string, label: string) => <button type="button" className="mi mgroup" aria-expanded={!!groups[id]} onClick={() => setGroups((g) => ({ ...g, [id]: !g[id] }))}>
    <span>{label}</span><Icon name={groups[id] ? 'chevronDown' : 'chevronRight'} size={14} /></button>;
  useEscapeLayer(!!menu, () => { setMenu(null); (document.activeElement as HTMLElement | null)?.blur(); });
  const feat = useServerConfig((s) => s.features);
  const appName = useServerConfig((s) => s.branding.appName);
  const [projects, setProjects] = useState<RecentProject[]>([]);
  const ref = useRef<HTMLElement>(null);
  const signedIn = useCloud((s) => s.status === 'signedIn');
  // Recent: this browser's projects and, when signed in, the server's — a project made elsewhere (by Claude
  // over MCP, on another device, shared with me) is only on the server until it is opened here once
  useEffect(() => {
    if (menu !== 'project') return;
    let live = true;
    void (async () => {
      const [local, remote] = await Promise.all([listProjects(), signedIn ? listCloud().catch(() => []) : Promise.resolve([])]);
      const rows = new Map<string, RecentProject>(local.map((p) => [p.id, { id: p.id, name: p.name, updatedAt: p.updatedAt }]));
      for (const p of remote) {
        const had = rows.get(p.id);
        if (!had) rows.set(p.id, { id: p.id, name: p.name, updatedAt: p.updatedAt, cloudOnly: true });
        else if (p.updatedAt > had.updatedAt) rows.set(p.id, { ...had, name: p.name, updatedAt: p.updatedAt });
      }
      if (live) setProjects([...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt));
    })();
    return () => { live = false; };
  }, [menu, signedIn]);
  useEffect(() => { const f = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(null); }; addEventListener('pointerdown', f); return () => removeEventListener('pointerdown', f); }, []);
  // This badge reports the browser checkpoint. The Cloud chip reports the
  // separate server sync, which may still be pending after local save.
  const saved = t({ saved: 'Saved locally', dirty: 'Unsaved changes', saving: 'Saving…', error: 'Save failed', local: 'Recovery copy only' }[saveState]);
  const item = (label: string, fn: () => void, hint?: string, danger?: boolean, off?: boolean) => <button type="button" className={'mi' + (danger ? ' danger' : '')} disabled={off} onClick={() => { setMenu(null); fn(); }}><span>{label}</span>{hint && <kbd>{hint}</kbd>}</button>;
  /** a menu item that changes the project: off while the editor is read-only (view-only share, maintenance) */
  const edit = (label: string, fn: () => void, hint?: string) => item(label, fn, hint, false, readOnly);

  return (
    <header className="topbar" ref={ref}>
      <div className="brand"><span className="logo"><BrandLogo /></span><b>{appName}</b></div>
      <div className="docname">
        <button type="button" className="docbtn" aria-haspopup="menu" aria-expanded={menu === 'project'} onClick={() => setMenu(menu === 'project' ? null : 'project')}><span>{doc.name}</span><Icon name="chevronDown" size={16} /></button>
        {/* a quiet dot when all is well; words only when something needs attention */}
        <span className={'saved ' + saveState} role="status" title={saved} aria-label={saved}>{saveState === 'error' || saveState === 'local' ? saved : <span className="sr-only">{saved}</span>}</span>
        {menu === 'project' && (
          <div className="menu" role="menu" style={{ left: 0 }}>
            <div className="mh">{t('Project')}</div>
            {edit(t('New project…'), () => set({ dialog: 'projects' }))}
            {edit(t('Rename'), () => set({ dialog: 'rename' }))}
            {edit(t('Duplicate project'), () => void A.duplicateProject())}
            {edit(t('Save now'), () => runCommand('save'), keys('save'))}
            <div className="mh">{t('Recent')}</div>
            {projects.slice(0, 8).map((p) => <button key={p.id} type="button" className={'mi' + (p.id === doc.id ? ' cur' : '')} onClick={() => {
              setMenu(null);
              if (p.id === doc.id) return;
              if (p.cloudOnly) void openCloudProject(p.id).catch((e: Error) => useEditor.getState().notify(serverText(e.message)));
              else void A.openProject(p.id);
            }}><span>{p.name}</span><small>{new Date(p.updatedAt).toLocaleDateString()}</small></button>)}
            {!projects.length && <p className="muted pad">{t('No saved projects yet.')}</p>}
            {item(t('All projects…'), () => set({ dialog: 'projects' }))}
            {item(t('Trash…'), () => set({ dialog: 'trash' }))}
          </div>
        )}
      </div>
      {/* v1.32.3: the shape categories are only in the Shapes panel (they were also here, twice on screen) */}
      <span className="grow" />
      <div className="tb-group undo">
        <IconButton icon="undo" label={`${t('Undo')}${undoLabel ? ' ' + t(undoLabel) : ''}${kb('undo')}`} onClick={() => runCommand('undo')} disabled={!canUndo} />
        <IconButton icon="redo" label={`${t('Redo')}${redoLabel ? ' ' + t(redoLabel) : ''}${kb('redo')}`} onClick={() => runCommand('redo')} disabled={!canRedo} />
      </div>
      <div className="tb-group hide-sm">
        {feat.autoLayout && <IconButton icon="layout" label={t('Auto layout') + kb('layout')} onClick={() => runCommand('layout')} disabled={readOnly} />}
        {/* grouping appears only when it can do something (it is also in the right-click menu and More) */}
        {selCount >= 2 && <IconButton icon="groupIcon" label={t('Group') + kb('group')} onClick={() => runCommand('group')} disabled={readOnly} />}
        <IconButton icon="search" label={t('Find') + kb('find')} onClick={() => runCommand('find')} />
      </div>
      <span className="tb-sep hide-sm" aria-hidden="true" />
      {feat.mode3d && <span className="mode-seg"><Seg value={mode} onChange={(m) => set({ mode: m })} options={[['2d', '2D', t('Precise 2D editing (3)')], ['3d', '3D', t('Isometric 3D (3)')]]} /></span>}
      {mode === '3d' && <div className="tb-group hide-sm">
        <IconButton icon="orbitL" label={t('Orbit left') + kb('rotateLeft')} onClick={() => runCommand('rotateLeft')} />
        <IconButton icon="orbitR" label={t('Orbit right') + kb('rotateRight')} onClick={() => runCommand('rotateRight')} />
      </div>}
      <span className="tb-sep hide-sm" aria-hidden="true" />
      <PresenceChip />
      <AiChip />
      <NotificationBell />
      <CloudChip />
      {feat.present && <div className="cta-split">
        <button type="button" className="cta" onClick={() => runCommand('present')} title={t('Present') + kb('present')}><Icon name="play" size={16} /><span className="hide-sm">{t('Present')}</span></button>
        {(feat.timeline || feat.simulation || feat.tour) && <button type="button" className="cta cta-caret" data-menu-toggle="" aria-haspopup="menu" aria-expanded={!!presentMenu} title={t('Timeline and tour')} aria-label={t('Timeline and tour')}
          onClick={(e) => setPresentMenu(presentMenu ? null : e.currentTarget)}><Icon name="chevronDown" size={14} /></button>}
      </div>}
      {presentMenu && <PopMenu anchor={presentMenu} label={t('Timeline and tour')} onClose={() => setPresentMenu(null)} items={[
        { label: t('Present'), icon: 'play', kbd: keys('present'), run: () => runCommand('present') },
        { sep: true },
        ...(feat.timeline ? [{ label: t('Timeline'), icon: 'film', checked: timelineOpen, kbd: keys('timeline'), run: () => runCommand('timeline') }] : []),
        ...(feat.simulation ? [{ label: t('Simulation…'), icon: 'pulse', checked: simOpen, kbd: keys('simulation'), hint: t('Walk through this diagram step by step'), run: () => runCommand('simulation') }] : []),
        ...(feat.tour ? [{ label: t('Tour…'), icon: 'target', run: () => runCommand('tour') },
          { label: t('Add a tour stop'), icon: 'plus', disabled: readOnly, hint: t('Add a tour stop from the current page, camera and 2D/3D mode'), run: () => runCommand('addTourStop') }] : []),
      ]} />}
      <div className="rel">
        <button type="button" className="btn" aria-haspopup="menu" aria-expanded={menu === 'share'} onClick={() => setMenu(menu === 'share' ? null : 'share')}><Icon name="share" size={16} /><span className="hide-sm">{t('Share')}</span></button>
        {menu === 'share' && (
          <div className="menu" role="menu" style={{ right: 0 }}>
            <div className="mh">{t('Collaborate')}</div>
            {/* v1.24: people, groups, team and links — viewers open it too (who has access, leave) */}
            {(feat.shareLinks || feat.shareUsers || feat.shareGroups || feat.groupProjects) && item(t('Share…'), () => set({ dialog: 'share' }))}
            {feat.versions && item(t('Version history…'), () => set({ dialog: 'versions' }))}
            <div className="mh">{t('Export')}</div>
            {feat.exportImages && item(t('PNG / SVG / PDF…'), () => set({ dialog: 'export' }), keys('exportPng'))}
            {feat.exportHtml && item(t('Interactive HTML viewer'), A.exportHtml)}
            {feat.exportDrawio && item(t('draw.io file (.drawio)'), A.exportDrawio)}
            {feat.exportJson && item(t('Project JSON'), A.exportJson)}
          </div>
        )}
      </div>
      <div className="rel">
        <IconButton icon="more" label={t('More')} onClick={() => setMenu(menu === 'more' ? null : 'more')} />
        {menu === 'more' && (
          <div className="menu more-menu" role="menu" style={{ right: 0 }}>
            <div className="mh">{t('File')}</div>
            {edit(t('Import…'), () => set({ dialog: 'import' }), keys('open'))}
            {item(t('Export…'), () => set({ dialog: 'export' }), keys('exportPng'))}
            <div className="mh">{t('Page')}</div>
            {edit(t('New blank page'), () => A.newPage())}
            {edit(t('New page from template…'), () => set({ dialog: 'templates' }))}
            {edit(t('Duplicate page'), () => A.duplicatePage())}
            {group('edit', t('Edit'))}
            {groups.edit && <div className="mgroup-b">
              {edit(t('Delete selection'), () => runCommand('delete'), keys('delete'))}
              {edit(t('Group'), () => runCommand('group'), keys('group'))}
              {edit(t('Ungroup'), () => runCommand('ungroup'), keys('ungroup'))}
              {item(t('Select all'), () => runCommand('selectAll'), keys('selectAll'))}
              {item(t('Copy style'), () => runCommand('copyStyle'), keys('copyStyle'))}
              {edit(t('Paste style'), () => runCommand('pasteStyle'), keys('pasteStyle'))}
              {feat.scratchpad && edit(t('Add selection to scratchpad'), A.addToScratchpad)}
              {edit(t('Edit style…'), () => runCommand('editStyle'), keys('editStyle'))}
              {edit(t('Edit data…'), () => runCommand('editData'), keys('editData'))}
              {item(t('History…'), () => runCommand('history'), keys('history'))}
            </div>}
            {(feat.present || feat.timeline || feat.simulation || feat.tour) && <div className="more-present">
              <div className="mh">{t('Present')}</div>
              {feat.present && item(t('Present'), () => runCommand('present'), keys('present'))}
              {feat.timeline && <button type="button" className="mi" role="menuitemcheckbox" aria-checked={timelineOpen} aria-keyshortcuts={keys('timeline') ? ariaKeys(keys('timeline')!) : undefined} onClick={() => { setMenu(null); runCommand('timeline'); }}><span>{t('Timeline')}</span>{keys('timeline') && <kbd aria-hidden="true">{keys('timeline')}</kbd>}{timelineOpen && <Icon name="check" size={14} />}</button>}
              {feat.simulation && <button type="button" className="mi" role="menuitemcheckbox" aria-checked={simOpen} aria-keyshortcuts={keys('simulation') ? ariaKeys(keys('simulation')!) : undefined} onClick={() => { setMenu(null); runCommand('simulation'); }}><span>{t('Simulation…')}</span>{keys('simulation') && <kbd aria-hidden="true">{keys('simulation')}</kbd>}{simOpen && <Icon name="check" size={14} />}</button>}
              {feat.tour && item(t('Tour…'), () => runCommand('tour'))}
              {feat.tour && edit(t('Add a tour stop'), () => runCommand('addTourStop'))}
            </div>}
            <div className="mh">{t('View')}</div>
            <button type="button" className="mi" role="menuitemcheckbox" aria-checked={layersOn} onClick={() => { runCommand('layers'); setMenu(null); }}><span>{t('Layers')}</span>{keys('layers') && <kbd>{keys('layers')}</kbd>}{layersOn && <Icon name="check" size={14} />}</button>
            <button type="button" className="mi" role="menuitemcheckbox" aria-checked={fpsMeter} onClick={() => { runCommand('fpsMeter'); setMenu(null); }}><span>{t('Show FPS')}</span>{keys('fpsMeter') && <kbd>{keys('fpsMeter')}</kbd>}{fpsMeter && <Icon name="check" size={14} />}</button>
            {feat.autoLayout && group('layout', t('Auto layout'))}
            {feat.autoLayout && groups.layout && <div className="mgroup-b">
              {(['hierarchical', 'tree', 'radial', 'circle', 'grid', 'organic'] as const).map((k) => <button key={k} type="button" className="mi" disabled={readOnly} onClick={() => { setMenu(null); void A.autoLayout(k, k === 'tree' ? 'TB' : 'LR'); }}><span>{t('Layout')}: {t(k)}</span></button>)}
            </div>}
            <div className="mh">{t('Help')}</div>
            {item(t('User guide (step by step)'), () => set({ dialog: 'guide' }))}
            {item(t('Keyboard shortcuts'), () => set({ dialog: 'shortcuts' }), '?')}
            {item(t('Settings'), () => set({ dialog: 'settings' }))}
          </div>
        )}
      </div>
    </header>
  );
}

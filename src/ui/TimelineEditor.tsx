import { Select } from './Select';
import { Icon } from './Icon';
import { useFloatDrag } from './useFloatDrag';
import { MotionCorner, MotionTabs } from './MotionTabs';
import { MOTION_DEFAULT_H } from './motionHeight';
import { useWide } from './sim/useWide';
import { useServerConfig } from '../state/config';
import { t } from '../i18n';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { command, editPage } from '../core/history';
import { uid } from '../core/model';
import { emptyTimeline, mergeTimelineWindows, ordered, trackWindow, windowProgress, windowsProgress, type Timeline as TimelineSpec, type TimelineEasing, type TimelineTrack } from '../core/timeline';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';


/** The keyframe editor under the canvas (v1.23: its own chunk, loaded when the timeline is opened). */
export function TimelineEditor({ spec: saved, editable }: { spec?: TimelineSpec; editable: boolean }) {
  const feat = useServerConfig((s) => s.features);
  const mode = useEditor((s) => s.mode);
  const spec = useMemo(() => saved ?? emptyTimeline(), [saved]);
  const page = useEditor(currentPage);
  const selection = useEditor((s) => s.selection);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  // v1.29: while a step simulation is shown, its clock drives these keyframes (CanvasView) — this
  // editor's own player stands down so the two never run at once
  const simOn = useEditor((s) => s.sim.on);
  const [preview, setPreview] = useState(false);
  const [active, setActive] = useState<string>();
  const [exporting, setExporting] = useState<'' | '2d' | '3d'>(''); // which button is recording: only that one shows progress
  const [exportProgress, setExportProgress] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [layout, setLayout] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('isodraw.timeline.layout') || '{}');
      // width is kept in px (not a share of the stage): resizing the side panels must not stretch or
      // squeeze a timeline that still fits; CSS max-width only narrows it when the stage gets too small
      return { height: Math.max(220, Math.min(700, Number(saved.height) || MOTION_DEFAULT_H)), labelWidth: Math.max(140, Math.min(480, Number(saved.labelWidth) || 240)),
        widthPx: Number(saved.widthPx) >= 500 && Number(saved.widthPx) <= 8000 ? Math.round(Number(saved.widthPx)) : undefined as number | undefined };
    } catch { return { height: MOTION_DEFAULT_H, labelWidth: 240, widthPx: undefined as number | undefined }; }
  });
  const panel = useRef<HTMLElement>(null);
  // v1.32.2: the timeline moves like the simulation panel (drag its handle or the empty part of its
  // first row) and takes its width from either edge; the width saved by older versions is kept
  const wide = useWide();
  // v1.35: the timeline is a tab of the simulation panel — same dock, same place and width (see MotionTabs)
  const dock = useEditor((s) => s.settings.simDock ?? 'bottom');
  const side = dock === 'left' || dock === 'right';
  const drag = useFloatDrag(side ? 'simPanel.side' : 'simPanel', wide, { minWidth: side ? 420 : 500, movable: dock === 'bottom' });
  const setPanel = (el: HTMLElement | null) => { panel.current = el; drag.ref.current = el; };
  const resizing = useRef<{ id: number; kind: 'height' | 'label'; start: number; value: number } | null>(null);
  // Paint progress in the playback frame even when the 3D canvas delays a React commit.
  const paintProgress = (current: number) => {
    panel.current?.querySelectorAll<HTMLElement>('.timeline-span[data-start][data-end]').forEach((span) => {
      const start = Number(span.dataset.start), end = Number(span.dataset.end);
      const fill = span.firstElementChild as HTMLElement | null;
      if (fill) fill.style.transform = `scaleX(${windowProgress({ start, end }, current).progress})`;
    });
    panel.current?.querySelectorAll<HTMLElement>('.timeline-playhead, .timeline-axis-playhead').forEach((head) => {
      head.style.left = `${100 * current / spec.duration}%`;
    });
  };
  useEffect(() => { try { localStorage.setItem('isodraw.timeline.layout', JSON.stringify(layout)); } catch { /* private browsing */ } }, [layout]);
  const resizeStart = (event: ReactPointerEvent<HTMLButtonElement>, kind: 'height' | 'label') => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizing.current = { id: event.pointerId, kind, start: kind === 'height' ? event.clientY : event.clientX,
      value: kind === 'height' ? layout.height : layout.labelWidth };
  };
  const resizeMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = resizing.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.kind === 'height') {
      const height = Math.round(Math.max(220, Math.min(innerHeight * .7, drag.value + drag.start - event.clientY)));
      if (height < drag.value - 8) setDetailsOpen(false);
      setLayout((old) => ({ ...old, height }));
    }
    else setLayout((old) => ({ ...old, labelWidth: Math.round(Math.max(140, Math.min(480, (panel.current?.clientWidth || 900) * .45, drag.value + event.clientX - drag.start))) }));
  };
  const resizeEnd = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (resizing.current?.id !== event.pointerId) return;
    resizing.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const at = Math.min(time, spec.duration);
  const selected = spec.tracks.find((track) => track.id === active);
  const ticks = useMemo(() => timelineTicks(spec.duration), [spec.duration]);
  const rows = useMemo(() => {
    const result: { key: string; title: string; tracks: TimelineTrack[] }[] = [];
    // Previously saved spotlight samples predate named groups. Group their
    // shape tracks by activation time without changing the user's document.
    const legacySample = spec.tracks.length >= 10 && spec.tracks.every((track) => track.kind === 'spotlight' && !track.group);
    const starts = legacySample ? [...new Set(spec.tracks.filter((track) => 'target' in track && page.nodes.some((node) => node.id === track.target))
      .map((track) => trackWindow(track)?.start).filter((start): start is number => start !== undefined))].sort((a, b) => a - b) : [];
    const inferred = (track: TimelineTrack) => {
      if (!starts.length) return undefined;
      const start = trackWindow(track)?.start ?? 0;
      const index = starts.reduce((found, value, i) => value <= start ? i : found, 0);
      const stage = spec.tracks.find((candidate) => trackWindow(candidate)?.start === starts[index] &&
        page.nodes.some((node) => node.id === ('target' in candidate ? candidate.target : '') && node.kind === 'shape' && node.transform.width > 100));
      return stage ? page.nodes.find((node) => node.id === ('target' in stage ? stage.target : ''))?.text.title : `Stage ${index + 1}`;
    };
    for (const track of spec.tracks) {
      const group = track.group ?? (legacySample ? inferred(track) : undefined);
      const key = group ? `group:${group}` : `track:${track.id}`;
      let row = result.find((item) => item.key === key);
      if (!row) { row = { key, title: group ?? '', tracks: [] }; result.push(row); }
      row.tracks.push(track);
    }
    return result;
  }, [spec.tracks, page.nodes]);
  const targets = [
    ...page.nodes.filter((node) => node.kind !== 'group' && selection.has(node.id)).map((node) => ({ kind: 'shape' as const, target: node.id })),
    ...page.edges.filter((edge) => selection.has(edge.id)).map((edge) => ({ kind: 'connector' as const, target: edge.id }))
  ].filter((item) => !spec.tracks.some((track) => track.kind === item.kind && track.target === item.target));

  useEffect(() => () => { if (!useEditor.getState().sim.on) A.env.renderer?.clearTimeline(); }, []);
  useEffect(() => {
    if (!spec.tracks.some(track => track.keys.length)) {
      setPlaying(false); setPreview(false);
    }
    if (active && !spec.tracks.some(track => track.id === active)) setActive(undefined);
  }, [spec.tracks, active]);
  useEffect(() => {
    if (simOn) return;
    if (preview) A.env.renderer?.previewTimeline(spec, at, playing);
    else A.env.renderer?.clearTimeline();
  }, [spec, at, preview, playing, simOn]);
  useEffect(() => { if (simOn) setPlaying(false); }, [simOn]);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - (time >= spec.duration ? 0 : time);
    let frame: number;
    const tick = (now: number) => {
      const elapsed = now - start;
      const current = spec.loop ? elapsed % spec.duration : Math.min(elapsed, spec.duration);
      paintProgress(current);
      setTime(current);
      if (!spec.loop && elapsed >= spec.duration) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // The playhead is sampled on start and then advances from the monotonic clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, spec.duration, spec.loop]);

  const save = (next: TimelineSpec) => useEditor.getState().run(command('Edit timeline', (doc) =>
    editPage(doc, page.id, (draft) => { draft.page.timeline = next; })));
  const update = (next: TimelineTrack) => save({ ...spec, tracks: spec.tracks.map((track) => track.id === next.id ? next : track) });
  const add = (track: TimelineTrack) => {
    save({ ...spec, tracks: [...spec.tracks, track] });
    setActive(track.id);
    setDetailsOpen(true);
  };
  const seek = (value: number) => { setPlaying(false); setPreview(true); paintProgress(value); setTime(value); };
  const stop = () => { setPlaying(false); setPreview(false); paintProgress(0); setTime(0); };
  const addKey = (track: TimelineTrack) => {
    if (track.kind === 'camera') {
      const camera = A.env.renderer?.sessionCamera;
      if (!camera) return;
      const { x, y, zoom, az, el } = camera;
      update({ ...track, keys: ordered([...track.keys, { at, value: { x, y, zoom, az, el } }], spec.duration) });
    } else {
      update({ ...track, keys: ordered([...track.keys, { at, value: 1 }], spec.duration) });
    }
  };
  const name = (track: TimelineTrack) => track.kind === 'camera' ? 'Camera' :
    (track.kind === 'shape' || track.kind === 'spotlight' && page.nodes.some((node) => node.id === track.target)) ? page.nodes.find((node) => node.id === track.target)?.text.title || 'Shape' :
      page.edges.find((edge) => edge.id === track.target)?.label || 'Connector';

  return <section ref={setPanel} className={'timeline-body' + (drag.dragging ? ' dragging' : '')} aria-label={t('Animation timeline')}
    style={{ height: layout.height, width: '100%', '--timeline-label-width': `${layout.labelWidth}px`, ...(wide ? drag.style : {}) } as CSSProperties}>
    <button type="button" className="timeline-height-grip" aria-label={t('Resize timeline height')} title={t('Drag to resize timeline height')}
      onPointerDown={(event) => resizeStart(event, 'height')} onPointerMove={resizeMove} onPointerUp={resizeEnd} onPointerCancel={resizeEnd} />
    {wide && <>
      {dock !== 'left' && <button type="button" className="float-edge l" {...drag.edge('left')} aria-label={t('Resize the timeline from its left edge')}
        title={t('Drag to change the width · ← → · double-click: default width')} />}
      {dock !== 'right' && <button type="button" className="float-edge r" {...drag.edge('right')} aria-label={t('Resize the timeline from its right edge')}
        title={t('Drag to change the width · ← → · double-click: default width')} />}
    </>}
    {/* v1.28 (C6): the canvas no longer has a Timeline button, so the panel closes itself */}
    {/* top right, next to the close button; the header keeps room for both (v1.34.1) */}
    <MotionCorner which="timeline" />
    <div className="timeline-controls timeline-head" {...(wide ? drag.header : {})}>
      {wide && dock === 'bottom' && <button type="button" className="ib sim-grip" {...drag.handle}
        title={t('Drag to move the timeline · arrow keys move it · double-click or Home puts it back')}
        aria-label={t('Move the timeline')}><Icon name="grip" size={16} /></button>}
      <MotionTabs />
      <button type="button" className="btn" disabled={simOn || !spec.tracks.some((track) => track.keys.length)} title={simOn ? t('The simulation is playing these keyframes') : undefined} onClick={() => { setPreview(true); setPlaying(!playing); }}>{playing ? t('Pause timeline') : t('Play timeline')}</button>
      <button type="button" className="btn" onClick={stop}>{t('Stop timeline')}</button>
      <label className="timeline-scrub">{t('Playhead ')}<input aria-label={t('Timeline playhead')} type="range" min={0} max={spec.duration} step={1} value={Math.round(at)} onChange={(e) => seek(e.target.valueAsNumber)} /></label>
      <output>{(at / 1000).toFixed(2)} s</output>
      {feat.videoExport && <button type="button" className={`btn${exporting === '2d' ? ' busy' : ''}`} aria-busy={exporting === '2d'} title={t('Record the flat (2D) view of this page as a video')}
        disabled={!!exporting || !spec.tracks.some((track) => track.keys.length)} onClick={async () => {
        setPlaying(false); setExporting('2d'); setExportProgress(0);
        try {
          const doc = useEditor.getState().doc;
          const video = await import('../core/io/video');
          const { ext, mime } = video.pickVideoFormat();
          const blob = await video.timelineVideo(page, doc, setExportProgress);
          const { download } = await import('../state/actions');
          download(blob, `${doc.name}-${page.name}-timeline.${ext}`, mime.split(';')[0]);
        } catch (error) { useEditor.getState().notify(error instanceof Error ? t(error.message) : t('Video export failed.')); }
        finally { setExporting(''); setExportProgress(0); }
      }}>{exporting === '2d' ? `${t('Recording')} ${Math.round(exportProgress * 100)}%` : t('Export 2D video')}</button>}
      {feat.videoExport && <button type="button" className={`btn${exporting === '3d' ? ' busy' : ''}`} aria-busy={exporting === '3d'}
        title={mode !== '3d' ? t('Switch to the 3D view to record it') : t('Record the isometric 3D view of this page as a video')}
        disabled={mode !== '3d' || !!exporting || !A.env.renderer || !spec.tracks.some((track) => track.keys.length)} onClick={async () => {
        setPlaying(false); setPreview(false); setExporting('3d'); setExportProgress(0);
        try {
          const renderer = A.env.renderer!;
          const doc = useEditor.getState().doc;
          const video = await import('../core/io/video');
          const { ext, mime } = video.pickVideoFormat();
          const blob = await video.timelineVideo3d(renderer, spec, setExportProgress);
          const { download } = await import('../state/actions');
          download(blob, `${doc.name}-${page.name}-3d-timeline.${ext}`, mime.split(';')[0]);
        } catch (error) { useEditor.getState().notify(error instanceof Error ? t(error.message) : t('3D video export failed.')); }
        finally { setExporting(''); setExportProgress(0); setPreview(false); }
      }}>{exporting === '3d' ? `${t('Recording')} ${Math.round(exportProgress * 100)}%` : t('Export 3D video')}</button>}
      {editable && <>
        <label>{t('Duration (s) ')}<input aria-label={t('Timeline duration')} type="number" min=".5" max="600" step=".5" key={spec.duration} defaultValue={spec.duration / 1000} onBlur={(e) => {
          const value = e.target.valueAsNumber * 1000;
          if (!Number.isFinite(value) || value < 500 || value > 600000 || value === spec.duration) return;
          const duration = Math.max(value, ...spec.tracks.flatMap((track) => track.keys.map((key) => key.at)));
          e.target.value = String(duration / 1000);
          save({ ...spec, duration });
        }} /></label>
        <label><input type="checkbox" checked={spec.loop} onChange={(e) => save({ ...spec, loop: e.target.checked })} /> {t('Loop')}</label>
      </>}
    </div>
    {editable && <>
      <div className="timeline-controls">
        <button type="button" className="btn" disabled={!targets.length} onClick={() => {
          const tracks = targets.map((target): TimelineTrack => ({ ...target, id: uid('track-'), keys: [] }));
          save({ ...spec, tracks: [...spec.tracks, ...tracks] });
          setActive(tracks[0].id);
          setDetailsOpen(true);
        }}>{t('Track selected items')}</button>
        <button type="button" className="btn" disabled={spec.tracks.some((track) => track.kind === 'camera')} onClick={() => add({ id: uid('track-'), kind: 'camera', keys: [] })}>{t('Add camera track')}</button>
        {/* v1.32.2: always there (greyed out until a track is picked), so picking a track no longer
            adds buttons, wraps the row and pushes the tracks below down */}
        <button type="button" className="btn" disabled={!selected} title={selected ? undefined : t('Pick a track first')}
          onClick={() => selected && addKey(selected)}>{selected?.kind === 'camera' ? t('Capture camera keyframe') : t('Add keyframe')}</button>
        <button type="button" className="btn" disabled={!selected} title={selected ? undefined : t('Pick a track first')}
          onClick={() => { if (!selected) return; stop(); save({ ...spec, tracks: spec.tracks.filter((track) => track.id !== selected.id) }); setActive(undefined); setDetailsOpen(false); }}>{t('Delete track')}</button>
      </div>
      {!spec.tracks.length && <p className="muted">{t('Select a shape or connector to add its track.')}</p>}
    </>}
    <TimelineRuler ticks={ticks} duration={spec.duration} at={at} onSeek={seek} splitter={{ resizeStart, resizeMove, resizeEnd }} />
    <div className="timeline-tracks">
        {rows.map((row) => {
          const grouped = row.tracks.length > 1 && row.key.startsWith('group:');
          const opened = expanded.has(row.key);
          return <div className="timeline-track-group" key={row.key}>
            {grouped && <div className="timeline-row timeline-summary">
              <button type="button" className="btn" aria-expanded={opened} onClick={() => {
                if (opened && row.tracks.some((track) => track.id === active)) { setActive(undefined); setDetailsOpen(false); }
                setExpanded((previous) => {
                const next = new Set(previous); if (next.has(row.key)) next.delete(row.key); else next.add(row.key); return next;
                });
              }}><span className="timeline-caret" aria-hidden="true">{opened ? '▾' : '▸'}</span><span className="timeline-name">{row.title}</span><small>({row.tracks.length})</small></button>
              <TimelineRail tracks={row.tracks} at={at} duration={spec.duration} ticks={ticks} />
            </div>}
            {(!grouped || opened) && row.tracks.map((track) => <div key={track.id} className={`timeline-row${grouped ? ' timeline-child' : ''}`}>
              <button type="button" className="btn" aria-pressed={active === track.id} onClick={() => { setActive(track.id); setDetailsOpen(true); }}>{name(track)}</button>
              <TimelineRail tracks={[track]} at={at} duration={spec.duration} ticks={ticks} onSeek={(value) => { setActive(track.id); setDetailsOpen(true); seek(value); }} onMoveKey={editable ? (oldAt, newAt) => {
                setActive(track.id);
                setDetailsOpen(true);
                if (track.kind === 'camera') update({ ...track, keys: ordered(track.keys.map((key) => key.at === oldAt ? { ...key, at: newAt } : key), spec.duration) });
                else update({ ...track, keys: ordered(track.keys.map((key) => key.at === oldAt ? { ...key, at: newAt } : key), spec.duration) });
                seek(newAt);
              } : undefined} />
            </div>)}
          </div>;
        })}
    </div>
    {editable && selected && <div className="timeline-details">
      <button type="button" className="timeline-details-toggle" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}>{detailsOpen ? '▾' : '▸'} Track setup · {name(selected)}</button>
      {detailsOpen && <>
      <label className="timeline-controls">{t('Track easing ')}<Select aria-label={t('Track easing')} value={selected.easing ?? 'linear'} onChange={(event) => update({ ...selected, easing: event.target.value as TimelineEasing })}>
        <option value="linear">{t('Linear')}</option><option value="easeIn">{t('Ease in')}</option><option value="easeOut">{t('Ease out')}</option><option value="easeInOut">{t('Ease in/out')}</option>
      </Select></label>
      {selected.keys.map((key) => <div key={key.at} className="timeline-controls">
        <label>{t('Time (ms) ')}<input aria-label={`Keyframe time ${key.at}`} type="number" min="0" max={spec.duration} defaultValue={key.at} onBlur={(e) => {
          const next = e.target.valueAsNumber;
          if (!Number.isFinite(next) || next === key.at) return;
          if (selected.kind === 'camera') update({ ...selected, keys: ordered(selected.keys.map((item) => item.at === key.at ? { ...item, at: next } : item), spec.duration) });
          else update({ ...selected, keys: ordered(selected.keys.map((item) => item.at === key.at ? { ...item, at: next } : item), spec.duration) });
        }} /></label>
        {selected.kind !== 'camera' && <label>{selected.kind === 'shape' ? 'Scale (0–4)' : selected.kind === 'spotlight' ? 'Highlight (0–1)' : 'Flow progress (0–1)'} <input aria-label={`Keyframe value ${key.at}`} type="number" min={0} max={selected.kind === 'shape' ? 4 : 1} step=".1" key={String(key.value)} defaultValue={Number(key.value)} onBlur={(e) => {
          const value = e.target.valueAsNumber;
          const max = selected.kind === 'shape' ? 4 : 1;
          if (Number.isFinite(value) && value >= 0 && value <= max && value !== key.value) update({ ...selected, keys: selected.keys.map((item) => item.at === key.at ? { ...item, value } : item) });
        }} /></label>}
        <button type="button" className="btn" onClick={() => {
          if (selected.kind === 'camera') update({ ...selected, keys: selected.keys.filter((item) => item.at !== key.at) });
          else update({ ...selected, keys: selected.keys.filter((item) => item.at !== key.at) });
        }}>{t('Delete keyframe')}</button>
      </div>)}
      </>}
    </div>}
  </section>;
}

const timeLabel = (ms: number) => `${Number((ms / 1000).toFixed(1))}s`;

function timelineTicks(duration: number) {
  const rough = duration / 5, scale = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
  const step = ([1, 2, 2.5, 5, 10].find((size) => size * scale >= rough) ?? 10) * scale;
  const ticks: number[] = [];
  for (let value = 0; value < duration; value += step) ticks.push(value);
  if (duration - (ticks[ticks.length - 1] ?? 0) < step * .55) ticks.pop();
  ticks.push(duration);
  return ticks;
}

function TimelineRuler({ ticks, duration, at, onSeek, splitter }: { ticks: number[]; duration: number; at: number; onSeek: (value: number) => void; splitter: {
  resizeStart: (event: ReactPointerEvent<HTMLButtonElement>, kind: 'height' | 'label') => void;
  resizeMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  resizeEnd: (event: ReactPointerEvent<HTMLButtonElement>) => void;
} }) {
  const seekAt = (element: HTMLElement, x: number) => {
    const rect = element.getBoundingClientRect();
    if (rect.width) onSeek(Math.round(Math.max(0, Math.min(1, (x - rect.left) / rect.width)) * duration));
  };
  return <div className="timeline-row timeline-ruler">
    <span>TIME <small>/ seconds</small></span>
    <button type="button" className="timeline-column-grip" aria-label={t('Resize timeline track names')} title={t('Drag to resize track names')}
      onPointerDown={(event) => splitter.resizeStart(event, 'label')} onPointerMove={splitter.resizeMove} onPointerUp={splitter.resizeEnd} onPointerCancel={splitter.resizeEnd} />
    <div className="timeline-rail-wrap">
      <button type="button" className="timeline-axis" aria-label={t('Timeline time ruler; drag to seek')}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); seekAt(event.currentTarget, event.clientX); }}
        onPointerMove={(event) => { if (event.buttons & 1) seekAt(event.currentTarget, event.clientX); }}>
        {ticks.map((tick, index) => <span key={tick} className={`timeline-tick${index === 0 ? ' first' : index === ticks.length - 1 ? ' last' : ''}`} style={{ left: `${100 * tick / duration}%` }}>{timeLabel(tick)}</span>)}
        <i className="timeline-axis-playhead" style={{ left: `${100 * at / duration}%` }} />
      </button>
      <span className="timeline-ruler-end">{timeLabel(duration)} total</span>
    </div>
  </div>;
}

function TimelineRail({ tracks, at, duration, ticks, onSeek, onMoveKey }: { tracks: TimelineTrack[]; at: number; duration: number; ticks: number[]; onSeek?: (at: number) => void; onMoveKey?: (oldAt: number, newAt: number) => void }) {
  const windows = mergeTimelineWindows(tracks.map(trackWindow).filter((window): window is { start: number; end: number } => !!window));
  const start = windows.length ? Math.min(...windows.map((window) => window.start)) : 0;
  const end = windows.length ? Math.max(...windows.map((window) => window.end)) : 0;
  const { state, progress } = windowsProgress(windows, at);
  return <div className="timeline-rail-wrap">
    <div className="timeline-rail" aria-label={`${state}: ${(start / 1000).toFixed(2)}–${(end / 1000).toFixed(2)} seconds`}>
      {ticks.slice(1, -1).map((tick) => <i key={tick} className="timeline-gridline" style={{ left: `${100 * tick / duration}%` }} />)}
      {windows.map((window, index) => {
        const segment = windowProgress(window, at);
        return <span key={`${window.start}:${window.end}:${index}`} data-start={window.start} data-end={window.end}
          className={`timeline-span ${segment.state.toLowerCase().replace(' ', '-')}`}
          style={{ left: `${100 * window.start / duration}%`, width: window.end > window.start ? `${100 * (window.end - window.start) / duration}%` : '3px' }}>
          <span className="timeline-span-progress" style={{ transform: `scaleX(${segment.progress})` }} />
        </span>;
      })}
      <span className="timeline-playhead" style={{ left: `${100 * at / duration}%` }} />
      {onSeek && tracks[0].keys.map((key) => <button type="button" key={key.at} className="timeline-key" style={{ left: `${100 * key.at / duration}%` }} aria-label={`Keyframe ${key.at} ms; drag to change time`} onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault(); onMoveKey?.(key.at, Math.max(0, Math.min(duration, key.at + (event.key === 'ArrowRight' ? 100 : -100))));
        } else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSeek(key.at); }
      }} onClick={() => { if (!onMoveKey) onSeek(key.at); }} onPointerDown={(event) => {
        if (!onMoveKey) return;
        const button = event.currentTarget;
        const rail = button.parentElement;
        if (!rail) return;
        const rect = rail.getBoundingClientRect();
        const pointer = event.pointerId;
        const origin = event.clientX;
        button.setPointerCapture(pointer);
        let moved = false;
        let next = key.at;
        button.onpointermove = (move) => {
          if (move.pointerId !== pointer) return;
          moved = moved || Math.abs(move.clientX - origin) > 3;
          if (!moved) return;
          next = Math.round(Math.max(0, Math.min(duration, (move.clientX - rect.left) / rect.width * duration)));
          button.style.left = `${100 * next / duration}%`;
        };
        button.onpointerup = (up) => {
          if (up.pointerId !== pointer) return;
          button.onpointermove = null; button.onpointerup = null; button.onpointercancel = null;
          button.releasePointerCapture(pointer);
          if (moved && next !== key.at) onMoveKey(key.at, next);
          else { button.style.left = `${100 * key.at / duration}%`; onSeek(key.at); }
        };
        button.onpointercancel = () => { button.onpointermove = null; button.onpointerup = null; button.onpointercancel = null; button.style.left = `${100 * key.at / duration}%`; };
      }}>◆</button>)}
    </div>
    <span className={`timeline-state ${state.toLowerCase().replace(' ', '-')}`}><b>{state === 'Done' ? 'Complete' : state}</b><small>{windows.length ? `${Math.round(progress * 100)}% · ${timeLabel(start)}–${timeLabel(end)}` : 'Add keyframes'}</small></span>
  </div>;
}

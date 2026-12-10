/** Fly-through editor: ordered camera stops across pages; Play runs them in present mode. */
import { useState } from 'react';
import { t } from '../i18n';
import * as A from '../state/actions';
import { useEditor } from '../state/store';
import { close, Modal } from './modal';
import { Icon } from './Icon';
import { Select } from './Select';

const st = () => useEditor.getState();

export function TourDialog() {
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const stops = doc.tour ?? [];
  const [renaming, setRenaming] = useState<string | null>(null);
  const [perStop, setPerStop] = useState(4);
  const [recording, setRecording] = useState(0); // 0 = idle, else percent
  const mode = useEditor((s) => s.mode);

  const exportVideo = async () => {
    const r = A.env.renderer;
    if (!r || !stops.length) return;
    setRecording(1);
    const wasPresent = st().present;
    st().set({ present: true, selection: new Set() });
    try {
      await new Promise((res) => setTimeout(res, 350)); // let the present chrome settle
      A.goTourStop(0);
      await new Promise((res) => setTimeout(res, 250));
      let current = 0;
      const stepMs = perStop * 1000;
      const blob = await (await import('../core/io/video')).sceneVideo3d(r, stops.length * stepMs, (at) => {
        const idx = Math.min(stops.length - 1, Math.floor(at / stepMs));
        if (idx !== current) { current = idx; A.goTourStop(idx); }
      }, (p) => setRecording(Math.max(1, Math.round(p * 100))));
      A.download(blob, `${st().doc.name}-tour.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, blob.type || 'video/webm');
      st().notify(t('Tour video saved'));
    } catch (e) { st().notify((e as Error).message); }
    finally { setRecording(0); if (!wasPresent) st().set({ present: false }); }
  };
  const pageName = (id: string) => doc.pages.find((p) => p.id === id)?.name ?? t('(deleted page)');

  return (
    <Modal title={t('Tour — fly-through')} wide foot={<>
      <span className="muted small">{stops.length ? `${stops.length} ${t('stop(s)')}` : t('No stops yet')}</span>
      <span className="grow" />
      <button type="button" className="btn" disabled={readOnly} onClick={() => A.addTourStop()}><Icon name="plus" size={15} /> {t('Add stop from current view')}</button>
      <label className="field slim"><span>{t('Seconds per stop')}</span>
        <Select value={perStop} aria-label={t('Seconds per stop')} onChange={(e) => setPerStop(Number(e.target.value))}>{[3, 4, 5, 8, 10].map((v) => <option key={v} value={v}>{v}s</option>)}</Select></label>
      <button type="button" className="btn" disabled={!stops.length || !!recording || mode !== '3d' || !A.env.renderer} title={mode !== '3d' ? t('Switch to 3D first — the recorder captures the 3D scene') : undefined} onClick={exportVideo}>
        {recording ? t('Recording') + ` ${recording}%` : t('Export video (WebM)')}</button>
      <button type="button" className="btn primary" disabled={!stops.length || !!recording} onClick={() => { close(); st().set({ present: true, selection: new Set() }); setTimeout(() => A.goTourStop(0), 80); }}><Icon name="play" size={15} /> {t('Play')}</button>
    </>}>
      <p className="muted small">{t('Frame the canvas how the audience should see it (page, 2D/3D, zoom, angle), then Add stop. Play walks the stops in present mode — ←/→ or Space to move, or turn on auto-advance in the bar.')}</p>
      {!stops.length ? <p className="muted">{t('Position the camera and add your first stop.')}</p> : (
        <div className="plist">
          {stops.map((stop, i) => (
            <div key={stop.id} className="prow">
              <span className="muted small tour-i">{i + 1}</span>
              <div className="pmain static">
                {renaming === stop.id
                  ? <input
                      autoFocus defaultValue={stop.label} maxLength={80}
                      onBlur={(e) => { const v = e.target.value.trim(); setRenaming(null); if (v && v !== stop.label) A.editTour((t) => t.map((x) => x.id === stop.id ? { ...x, label: v } : x), 'Rename tour stop'); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenaming(null); } }}
                    />
                  : <b onDoubleClick={() => !readOnly && setRenaming(stop.id)}>{stop.label}</b>}
                <span className="muted small">{pageName(stop.pageId)} · {stop.mode.toUpperCase()} · zoom {stop.camera.zoom.toFixed(2)}</span>
              </div>
              <button type="button" className="btn sm" title={t('Preview this stop')} onClick={() => A.goTourStop(i)}>{t('View')}</button>
              {!readOnly && <>
                <button type="button" className="ib" aria-label={t('Move up')} disabled={i === 0} onClick={() => A.editTour((t) => { const n = [...t]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; }, 'Reorder tour')}><Icon name="chevronUp" size={14} /></button>
                <button type="button" className="ib" aria-label={t('Move down')} disabled={i === stops.length - 1} onClick={() => A.editTour((t) => { const n = [...t]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n; }, 'Reorder tour')}><Icon name="chevronDown" size={14} /></button>
                <button type="button" className="ib" aria-label={t('Replace with current view')} title={t('Re-capture camera')} onClick={() => { const cam = A.env.renderer?.captureCamera(); if (cam) A.editTour((t) => t.map((x) => x.id === stop.id ? { ...x, pageId: st().pageId, mode: st().mode, camera: cam } : x), 'Update tour stop'); }}><Icon name="camera" size={14} /></button>
                <button type="button" className="ib danger" aria-label={t('Delete stop')} onClick={() => A.editTour((t) => t.filter((x) => x.id !== stop.id), 'Delete tour stop')}><Icon name="trash" size={14} /></button>
              </>}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

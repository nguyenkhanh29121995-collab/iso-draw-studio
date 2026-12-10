import { useEffect, useState } from 'react';
import { env } from '../state/actions';
import { currentPage, useEditor } from '../state/store';
import { t } from '../i18n';

/** Small non-interactive diagnostics overlay in the canvas: real frames per second in this browser, the slowest frame of the
 *  last second, how long the renderer itself spent per frame, the GPU draw calls of the last frame and the pixel ratio
 *  (lower than the screen's while the adaptive resolution is easing a slow device). Lets you measure on your own hardware. */
export function FpsMeter() {
  const enabled = useEditor((s) => s.settings.fpsMeter);
  return enabled ? <FpsReadout /> : null;
}

function FpsReadout() {
  const shapes = useEditor((s) => currentPage(s).nodes.length), links = useEditor((s) => currentPage(s).edges.length);
  const [stat, setStat] = useState({ fps: 0, worst: 0, render: 0, draws: 0, calls: 0, pr: 1 });
  useEffect(() => {
    let raf = 0, frames = 0, last = performance.now(), prev = last, worst = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      frames++; worst = Math.max(worst, now - prev); prev = now;
      if (now - last >= 1000) {
        setStat({ fps: Math.round((frames * 1000) / (now - last)), worst: Math.round(worst), render: env.renderer?.frameMs ?? 0, draws: env.renderer?.drawsPerSec ?? 0, calls: env.renderer?.drawCalls ?? 0, pr: env.renderer?.pixelRatio ?? 1 });
        frames = 0; worst = 0; last = now;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const tone = stat.fps >= 50 ? 'good' : stat.fps >= 30 ? 'ok' : 'bad';
  return (
    <div className="fps-meter" role="group" aria-label={t('FPS meter')} aria-live="off">
      <div><b className={tone}>{stat.fps || '–'}</b> FPS <span className="muted">· {t('slowest')} {stat.worst} ms</span></div>
      <div className="muted">{t('render')} {stat.render.toFixed(1)} ms · {t('redraws')} {stat.draws}/s</div>
      <div className="muted">{stat.calls} {t('draw calls')} · {t('sharpness')} ×{stat.pr.toFixed(2)}</div>
      <div className="muted">{shapes} {t('shapes')} · {links} {t('links')}</div>
    </div>
  );
}

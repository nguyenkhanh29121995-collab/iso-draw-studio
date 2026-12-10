import { pageBounds } from '../model';
import { ease, lerp, sample, trackWindow } from '../timeline';
import type { DiagramDocument, DiagramPage } from '../types';
import { pageToSvg } from './svg';
import type { SceneRenderer } from '../../render/SceneRenderer';
import type { Timeline } from '../timeline';
import { paintLabels } from '../../render/labelPainter';

/** The colour behind the 3D scene, exactly as the stage shows it (page colour, else the theme paper).
 *  The WebGL canvas itself is transparent, and transparent pixels encode as black in WebM/MP4. */
function stageBackground(renderer: SceneRenderer): string {
  const css = getComputedStyle(renderer.host).backgroundColor;
  return css && !/rgba\([^)]*,\s*0\)$/.test(css) && css !== 'transparent' ? css : '#f4f1e9';
}

/** Best recording format: MP4 (H.264) where the browser can encode it, since QuickTime, Keynote,
 *  PowerPoint and phones play it everywhere; WebM otherwise. */
export function pickVideoFormat(): { mime: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser does not support video recording.');
  const mp4 = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
  if (mp4) return { mime: mp4, ext: 'mp4' };
  const webm = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type));
  if (webm) return { mime: webm, ext: 'webm' };
  throw new Error('This browser cannot encode video.');
}

/** Record the live isometric scene, including its projected DOM labels. */
export async function timelineVideo3d(renderer: SceneRenderer, spec: Timeline, onProgress?: (progress: number) => void): Promise<Blob> {
  if (!spec.tracks.some((track) => track.keys.length)) throw new Error('Add timeline keyframes before exporting a video.');
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') throw new Error('This browser does not support video recording.');
  const { mime } = pickVideoFormat();
  const width = Math.max(2, Math.round(renderer.host.clientWidth));
  const height = Math.max(2, Math.round(renderer.host.clientHeight));
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Canvas recording is unavailable.');
  const bg = stageBackground(renderer);
  await document.fonts?.ready;
  const stream = canvas.captureStream(12);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const result = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Video encoding failed.'));
    recorder.onstop = () => chunks.length ? resolve(new Blob(chunks, { type: mime.split(';')[0] })) : reject(new Error('No video frames were recorded.'));
  });
  const renderFrame = async (at: number) => {
    renderer.previewTimeline(spec, at, true);
    renderer.invalidate(); // the canvas only redraws on change; a recorded frame must always be fresh
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    // paper first: the WebGL canvas is transparent and would record as black
    ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);
    ctx.drawImage(renderer.gl.domElement, 0, 0, width, height);
    // labels painted from the DOM (a <foreignObject> snapshot would taint the canvas and break recording)
    paintLabels(ctx, renderer.css.domElement, width / Math.max(1, renderer.host.clientWidth));
  };
  try {
    renderer.setSheetsHidden(true);
    await renderFrame(0);
    recorder.start();
    const started = performance.now();
    while (true) {
      const at = Math.min(spec.duration, performance.now() - started);
      await renderFrame(at);
      onProgress?.(at / spec.duration);
      if (at >= spec.duration) break;
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 1000 / 12 - (performance.now() - started - at))));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    recorder.stop();
    return await result;
  } catch (error) {
    if (recorder.state !== 'inactive') recorder.stop();
    void result.catch(() => undefined);
    throw error;
  } finally { stream.getTracks().forEach((track) => track.stop()); renderer.clearTimeline(); renderer.setSheetsHidden(false); }
}

/** Record the vector view of a page so labels and shapes are part of the video. */
export async function timelineVideo(page: DiagramPage, doc: DiagramDocument, onProgress?: (progress: number) => void): Promise<Blob> {
  const timeline = page.timeline;
  if (!timeline?.tracks.some((track) => track.keys.length)) throw new Error('Add timeline keyframes before exporting a video.');
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser does not support video recording.');
  const { mime } = pickVideoFormat();
  const exported = pageToSvg(page, doc, { interactive: true, flowAnimation: false });
  const paper = page.background.color || '#f3eee3';
  const image = new DOMParser().parseFromString(exported.svg, 'image/svg+xml');
  if (image.querySelector('parsererror')) throw new Error('Cannot prepare the diagram as SVG.');
  const svg = image.documentElement;
  const width = Math.max(2, Math.round(Math.min(1920, exported.width)));
  const height = Math.max(2, Math.round(width * exported.height / exported.width));
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas recording is unavailable.');
  const stream = canvas.captureStream(24);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const recorded = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Video encoding failed.'));
    recorder.onstop = () => chunks.length ? resolve(new Blob(chunks, { type: mime.split(';')[0] })) : reject(new Error('No video frames were recorded.'));
  });
  const elements = new Map([...svg.querySelectorAll('[data-id]')].map((item) => [item.getAttribute('data-id'), item]));
  const initialTransforms = new Map([...elements].map(([id, item]) => [id, item.getAttribute('transform') ?? '']));
  const initialDashes = new Map([...elements].map(([id, item]) => [id, item.querySelector('path')?.getAttribute('stroke-dasharray')]));
  const bounds = pageBounds(page);
  const originalView = svg.getAttribute('viewBox') ?? `0 0 ${exported.width} ${exported.height}`;
  const renderFrame = async (at: number) => {
    svg.setAttribute('viewBox', originalView);
    for (const track of timeline.tracks) {
      if (track.kind === 'camera') {
        const pose = sample(track.keys, at, (a, b, t) => ({
          x: lerp(a.x, b.x, ease(t, track.easing)), y: lerp(a.y, b.y, ease(t, track.easing)),
          zoom: lerp(a.zoom, b.zoom, ease(t, track.easing)), az: a.az, el: a.el
        }));
        if (pose) {
          const w = exported.width / pose.zoom, h = exported.height / pose.zoom;
          svg.setAttribute('viewBox', `${pose.x - (bounds?.x ?? 0) + 24 - w / 2} ${pose.y - (bounds?.y ?? 0) + 24 - h / 2} ${w} ${h}`);
        }
        continue;
      }
      const value = sample(track.keys, at, (a, b, t) => lerp(a, b, ease(t, track.easing)));
      const element = elements.get(track.target);
      if (value === undefined || !element) continue;
      if (track.kind === 'spotlight') {
        element.setAttribute('opacity', String(.42 + .58 * Math.max(0, Math.min(1, value))));
      } else if (track.kind === 'shape') {
        element.setAttribute('opacity', value > 0 ? '1' : '0');
        const node = page.nodes.find((item) => item.id === track.target);
        if (node) {
          const centerX = node.transform.x + node.transform.width / 2 - (bounds?.x ?? 0) + 24;
          const centerY = node.transform.y + node.transform.height / 2 - (bounds?.y ?? 0) + 24;
          element.setAttribute('transform', `${initialTransforms.get(track.target) ?? ''} translate(${centerX} ${centerY}) scale(${Math.max(.001, value)}) translate(${-centerX} ${-centerY})`);
        }
      } else {
        const path = element.querySelector('path');
        const window = trackWindow(track);
        if (path && window && at >= window.start && at < window.end) {
          path.setAttribute('stroke-dasharray', '10 8');
          path.setAttribute('stroke-dashoffset', String(-value * 36 * (Number(element.getAttribute('data-flow-direction')) === -1 ? -1 : 1)));
        } else if (path) {
          const original = initialDashes.get(track.target);
          if (original) path.setAttribute('stroke-dasharray', original);
          else path.removeAttribute('stroke-dasharray');
          path.removeAttribute('stroke-dashoffset');
        }
      }
    }
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
    try {
      const frame = new Image(); frame.src = url; await frame.decode();
      // paper first: transparent pixels encode as black, which hid the dark text
      context.fillStyle = paper; context.fillRect(0, 0, width, height); context.drawImage(frame, 0, 0, width, height);
    } finally { URL.revokeObjectURL(url); }
  };
  try {
    await renderFrame(0);
    recorder.start();
    const started = performance.now();
    while (true) {
      const elapsed = Math.min(timeline.duration, performance.now() - started);
      await renderFrame(elapsed);
      onProgress?.(elapsed / timeline.duration);
      if (elapsed >= timeline.duration) break;
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 1000 / 24 - (performance.now() - started - elapsed))));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    recorder.stop();
    return await recorded;
  } catch (error) {
    if (recorder.state !== 'inactive') recorder.stop();
    void recorded.catch(() => undefined);
    throw error;
  } finally { stream.getTracks().forEach((track) => track.stop()); }
}

/** Record the live 3D scene while a driver callback steers it (used for the
 *  tour fly-through). Same capture pipeline as timelineVideo3d: WebGL canvas
 *  plus the projected DOM labels, 12 fps WebM. */
export async function sceneVideo3d(renderer: SceneRenderer, durationMs: number, onTick: (at: number) => void, onProgress?: (progress: number) => void,
  /** v1.29: draw extra things over each frame (a simulation's step caption) */
  onPaint?: (ctx: CanvasRenderingContext2D, at: number, width: number, height: number) => void): Promise<Blob> {
  if (durationMs < 500) throw new Error('Nothing to record.');
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') throw new Error('This browser does not support video recording.');
  const { mime } = pickVideoFormat();
  const width = Math.max(2, Math.round(renderer.host.clientWidth));
  const height = Math.max(2, Math.round(renderer.host.clientHeight));
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Canvas recording is unavailable.');
  const bg = stageBackground(renderer);
  await document.fonts?.ready;
  const stream = canvas.captureStream(12);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const result = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Video encoding failed.'));
    recorder.onstop = () => chunks.length ? resolve(new Blob(chunks, { type: mime.split(';')[0] })) : reject(new Error('No video frames were recorded.'));
  });
  const renderFrame = async (at: number) => {
    onTick(at);
    renderer.invalidate(); // the canvas only redraws on change; a recorded frame must always be fresh
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    // paper first: the WebGL canvas is transparent and would record as black
    ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);
    ctx.drawImage(renderer.gl.domElement, 0, 0, width, height);
    // labels painted from the DOM (a <foreignObject> snapshot would taint the canvas and break recording)
    paintLabels(ctx, renderer.css.domElement, width / Math.max(1, renderer.host.clientWidth));
    onPaint?.(ctx, at, width, height);
  };
  try {
    renderer.setSheetsHidden(true);
    await renderFrame(0);
    recorder.start();
    const started = performance.now();
    while (true) {
      const at = Math.min(durationMs, performance.now() - started);
      await renderFrame(at);
      onProgress?.(at / durationMs);
      if (at >= durationMs) break;
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 1000 / 12 - (performance.now() - started - at))));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    recorder.stop();
    return await result;
  } catch (error) {
    if (recorder.state !== 'inactive') recorder.stop();
    void result.catch(() => undefined);
    throw error;
  } finally { stream.getTracks().forEach((track) => track.stop()); renderer.setSheetsHidden(false); }
}

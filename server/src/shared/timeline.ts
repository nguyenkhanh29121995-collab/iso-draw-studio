/** GENERATED from src/core/timeline.ts by scripts/gen-server-core.ts — do not edit by hand. */
/* eslint-disable */
// @ts-nocheck — the app's code, checked by the app's compiler
export interface TimelineCamera { x: number; y: number; zoom: number; az: number; el: number }
export interface TimelineKey<T> { at: number; value: T }
export type TimelineEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
const easingValues = new Set<TimelineEasing>(['linear', 'easeIn', 'easeOut', 'easeInOut']);
export type TimelineTrack =
  | { id: string; kind: 'shape' | 'connector' | 'spotlight'; target: string; group?: string; easing?: TimelineEasing; keys: TimelineKey<number>[] }
  | { id: string; kind: 'camera'; group?: string; easing?: TimelineEasing; keys: TimelineKey<TimelineCamera>[] };
export interface Timeline { duration: number; loop: boolean; tracks: TimelineTrack[] }

export const emptyTimeline = (): Timeline => ({ duration: 6000, loop: false, tracks: [] });
export function ease(t: number, kind: TimelineEasing = 'linear') {
  const p = Math.max(0, Math.min(1, t));
  return kind === 'easeIn' ? p * p : kind === 'easeOut' ? 1 - (1 - p) ** 2
    : kind === 'easeInOut' ? p * p * (3 - 2 * p) : p;
}
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function normalizeTimeline(value: unknown): Timeline | undefined {
  if (!value || typeof value !== 'object') return;
  const input = value as Partial<Timeline>;
  if (!isNumber(input.duration) || !Array.isArray(input.tracks)) return;
  const duration = Math.min(600000, Math.max(500, input.duration));
  const tracks: TimelineTrack[] = [];
  const seen = new Set<string>();
  for (const track of input.tracks) {
    if (!track || typeof track.id !== 'string' || seen.has(track.id) || !Array.isArray(track.keys)) continue;
    const easing: TimelineEasing | undefined = track.easing && easingValues.has(track.easing) ? track.easing : undefined;
    if (track.kind === 'camera') {
      tracks.push({ ...track, ...(track.easing !== undefined ? { easing } : {}), keys: ordered(track.keys.filter((key) => key && validCamera(key.value)), duration) });
    } else if ((track.kind === 'shape' || track.kind === 'connector' || track.kind === 'spotlight') && typeof track.target === 'string') {
      const cap = track.kind === 'shape' ? 4 : 1;
      tracks.push({ ...track, ...(track.easing !== undefined ? { easing } : {}), keys: ordered(track.keys.filter((key) => key && isNumber(key.value)).map((key) => ({ ...key, value: Math.max(0, Math.min(cap, key.value)) })), duration) });
    } else continue;
    seen.add(track.id);
  }
  return { duration, loop: input.loop === true, tracks };
}

function validCamera(value: TimelineCamera | null) {
  return value && [value.x, value.y, value.zoom, value.az, value.el].every(isNumber)
    && value.zoom >= .08 && value.zoom <= 8 && value.el > 0 && value.el < Math.PI / 2;
}

export function ordered<T>(keys: TimelineKey<T>[], duration: number) {
  const times = new Map<number, T>();
  for (const { at, value } of keys) if (isNumber(at)) times.set(Math.round(Math.min(duration, Math.max(0, at))), value);
  return Array.from(times, ([at, value]) => ({ at, value })).sort((a, b) => a.at - b.at);
}

export function sample<T>(keys: TimelineKey<T>[], at: number, interpolate: (a: T, b: T, t: number) => T): T | undefined {
  const first = keys[0];
  if (!first || at <= first.at) return first?.value;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    if (at <= b.at) return interpolate(a.value, b.value, (at - a.at) / (b.at - a.at));
  }
  return keys[keys.length - 1].value;
}

/** The interval in which a track actually changes; repeated hold keys do not extend it. */
export function trackWindow(track: TimelineTrack): { start: number; end: number } | undefined {
  const keys = track.keys;
  if (!keys.length) return;
  let first = -1, last = -1;
  for (let i = 1; i < keys.length; i++) {
    if (JSON.stringify(keys[i].value) !== JSON.stringify(keys[i - 1].value)) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return { start: keys[0].at, end: keys[0].at };
  return { start: keys[first - 1].at, end: keys[last].at };
}

export function windowProgress(window: { start: number; end: number } | undefined, at: number) {
  if (!window) return { state: 'No keys' as const, progress: 0 };
  if (at < window.start) return { state: 'Upcoming' as const, progress: 0 };
  if (at >= window.end) return { state: 'Done' as const, progress: 1 };
  return { state: 'Running' as const, progress: (at - window.start) / (window.end - window.start) };
}

/** Progress across the actual active intervals of a grouped row, excluding idle gaps. */
export function mergeTimelineWindows(windows: { start: number; end: number }[]) {
  const merged: { start: number; end: number }[] = [];
  for (const window of [...windows].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = merged[merged.length - 1];
    if (last && window.start <= last.end) last.end = Math.max(last.end, window.end);
    else merged.push({ ...window });
  }
  return merged;
}

export function windowsProgress(windows: { start: number; end: number }[], at: number) {
  windows = mergeTimelineWindows(windows);
  if (!windows.length) return { state: 'No keys' as const, progress: 0 };
  if (windows.every((window) => at < window.start)) return { state: 'Upcoming' as const, progress: 0 };
  if (windows.every((window) => at >= window.end)) return { state: 'Done' as const, progress: 1 };
  const total = windows.reduce((sum, window) => sum + Math.max(1, window.end - window.start), 0);
  const completed = windows.reduce((sum, window) => sum + Math.max(0, Math.min(Math.max(1, window.end - window.start), at - window.start)), 0);
  return { state: 'Running' as const, progress: completed / total };
}

/** Packets move only while playback crosses this track's changing interval. */
export function timelineConnectorActive(track: TimelineTrack, at: number, playing: boolean) {
  const window = trackWindow(track);
  return playing && !!window && at >= window.start && at < window.end;
}

/** Keep the final spotlight frame while returning connectors to their own flow. */
export function timelineCompleted(timeline: Timeline, at: number, playing: boolean) {
  return !playing && at >= timeline.duration;
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function cameraLerp(a: TimelineCamera, b: TimelineCamera, t: number): TimelineCamera {
  return {
    x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), zoom: lerp(a.zoom, b.zoom, t),
    az: a.az + Math.atan2(Math.sin(b.az - a.az), Math.cos(b.az - a.az)) * t,
    el: lerp(a.el, b.el, t)
  };
}

/** Remove only tracks belonging to deleted IDs. Other tracks, keys, groups and
 * the global clock are deliberately left intact (including camera tracks). */
export function removeTimelineTargets(timeline: Timeline | undefined, removed: ReadonlySet<string>): Timeline | undefined {
  if (!timeline || !removed.size) return timeline;
  const tracks = timeline.tracks.filter(track => track.kind === 'camera' || !removed.has(track.target));
  return tracks.length === timeline.tracks.length ? timeline : { ...timeline, tracks };
}

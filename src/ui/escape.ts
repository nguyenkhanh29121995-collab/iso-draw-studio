import { useEffect, useRef } from 'react';

/** One Escape per layer. Portalled children outrank their containing popup;
 * callbacks stay fresh without changing the order when their parent rerenders. */
type Layer = { priority: number; dismiss: () => void };
const layers: Layer[] = [];
export function registerEscape(dismiss: () => void, priority = 10) {
  const layer = { priority, dismiss };
  layers.push(layer);
  return () => { const i = layers.indexOf(layer); if (i >= 0) layers.splice(i, 1); };
}
export function useEscapeLayer(active: boolean, dismiss: () => void, priority = 10) {
  const latest = useRef(dismiss);
  latest.current = dismiss;
  useEffect(() => active ? registerEscape(() => latest.current(), priority) : undefined, [active, priority]);
}
export const isEscape = (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && e.keyCode !== 229;
export function consumeEscape(e: KeyboardEvent) { e.preventDefault(); e.stopImmediatePropagation(); }
export function escapeLayers(e: KeyboardEvent) {
  if (!isEscape(e) || e.defaultPrevented) return;
  if (e.repeat) { consumeEscape(e); return; }
  const layer = layers.reduce<Layer | undefined>((best, item) => !best || item.priority >= best.priority ? item : best, undefined);
  if (layer) { consumeEscape(e); layer.dismiss(); }
}
export function releaseField(e: KeyboardEvent): boolean {
  const target = e.target;
  if (!(target instanceof HTMLElement) || !target.matches('input, textarea, select, button, [contenteditable]:not([contenteditable="false"])') && !target.isContentEditable) return false;
  // Buttons must release focus too, but should not require an extra press to close a modal.
  if (target.matches('button') && !target.matches('[role="combobox"]')) { target.blur(); return false; }
  target.blur();
  consumeEscape(e);
  return true;
}

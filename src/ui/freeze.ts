/** Maintenance freeze (v1.20.5): while the admin's maintenance window runs, every control on the
 *  screen is disabled — buttons, tabs, fields, menus, Settings, Sign in, comments, Present, Share,
 *  page tabs, keyboard shortcuts. Only looking at the drawing works (drag to pan, wheel to zoom).
 *  Admins sign in at /?signin (that opens the sign-in dialog, which stays usable) and are not frozen
 *  (state/maintenance.ts). A view-only share is read-only but not frozen. */
import { useLayoutEffect } from 'react';
import { useEditor } from '../state/store';

/** Stays usable while frozen: the sign-in dialog opened with /?signin (for admins). */
const ALLOWED = '.frz-ok, .scrim';
const allowed = (t: EventTarget | null) => t instanceof Element && !!t.closest(ALLOWED);
/** the drawing surface: panning and zooming stay possible (the canvas controller ignores everything else) */
const onCanvas = (t: EventTarget | null) => t instanceof Element && !!t.closest('.stage') && !t.closest('button, input, select, textarea, [role="button"], [role="combobox"], .minimap, .ruler, .db-stage-bar');

export function useFreezeGuard(frozen: boolean, roomOnly = false) {
  useLayoutEffect(() => {
    if (!frozen) return;
    // close what was open: menus, dialogs (except signing in), Present
    const s = useEditor.getState();
    if (s.dialog && s.dialog !== 'account' && !(roomOnly && s.dialog === 'admin')) s.set({ dialog: null });
    if (s.present) s.set({ present: false });
    s.set({ commentUi: null, editingId: undefined });
    (document.activeElement as HTMLElement | null)?.blur?.();
    // Room locks also take editing chrome out of the tab order and accessibility tree.
    // Preserve previous inert values; admin controls in the separate allowed modal stay usable.
    const touched = new Map<HTMLElement, boolean>();
    const applyInert = () => {
      if (!roomOnly) return;
      const selectors = '.topbar,.rail,.lib,.side,.sbar,.mobile-bar,.dbml,.timeline,.minimap,.camera-view-picker,.rulers,.ruler-corner,.db-stage-bar,.panel-divider,.side-split';
      for (const el of document.querySelectorAll<HTMLElement>('.app :is(' + selectors + ')')) {
        if (el.closest(ALLOWED) || touched.has(el)) continue;
        touched.set(el, el.inert); el.inert = true;
      }
    };
    applyInert();
    const observer = roomOnly ? new MutationObserver(applyInert) : undefined;
    if (observer) observer.observe(document.querySelector('.app') ?? document.body, { childList: true, subtree: true });
    const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const click = (e: Event) => { if (!allowed(e.target)) stop(e); };
    const down = (e: Event) => { if (!allowed(e.target) && !onCanvas(e.target)) stop(e); };
    const key = (e: KeyboardEvent) => {
      if (allowed(e.target)) return;
      if (e.key === 'Escape') return; // closing a menu or the sign-in dialog is fine
      stop(e);
    };
    const opts = { capture: true };
    const types: [string, (e: Event) => void][] = [['click', click], ['dblclick', click], ['contextmenu', click], ['auxclick', click],
      ['pointerdown', down], ['mousedown', down], ['touchstart', down], ['dragstart', click], ['drop', click], ['paste', click], ['cut', click], ['copy', click], ['submit', click],
      ['keydown', key as (e: Event) => void], ['keypress', key as (e: Event) => void]];
    for (const [type, fn] of types) window.addEventListener(type, fn, opts);
    return () => { observer?.disconnect(); for (const [el, value] of touched) el.inert = value; for (const [type, fn] of types) window.removeEventListener(type, fn, opts); };
  }, [frozen, roomOnly]);
}

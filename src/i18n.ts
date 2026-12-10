/** Tiny i18n: English literals are the keys; `t()` looks them up in the
 * active language's dictionary and falls back to the English text itself.
 * The language lives in Settings (default: the server's default, else the browser
 * language) and is applied at startup. v1.39: switching it in Settings no longer reloads the
 * page — `switchLanguage` loads the words, then every component re-renders from the root
 * (main.tsx › Root uses `useLang`), keeping the diagram, the camera, open panels and their state.
 *
 * v1.23: the Vietnamese words are not in the main bundle. They start loading the
 * moment the language is known (store.ts sets it while the app's modules load) and
 * the app waits for them before its first render (main.tsx). The Admin panel's
 * words come with the Admin panel. */

import { useSyncExternalStore } from 'react';

export type Lang = 'en' | 'vi';

let lang: Lang = 'en';
/** the active Vietnamese words (filled by the loaders below) */
const VI: Record<string, string> = {};
let ready = false;
let core: Promise<void> | null = null, admin: Promise<void> | null = null, adminWanted = false;
const listeners = new Set<() => void>();

export const setLang = (next: Lang) => { lang = next; try { document.documentElement.lang = next; } catch { /* no document (tests) */ } if (next === 'vi') void loadLanguage().catch(() => undefined); };
export const getLang = (): Lang => lang;

/** The words of the current language (resolves at once for English). A failed download is tried
 *  again on the next call; until then the English text shows. */
export function loadLanguage(): Promise<void> {
  if (lang !== 'vi') return Promise.resolve();
  core ??= import('./i18n-vi').then((m) => { Object.assign(VI, m.VI); ready = true; }, (e) => { core = null; throw e; });
  return core;
}
/** The Admin panel's words, on top of the app's (the panel waits for them). */
export function loadAdminLanguage(): Promise<void> {
  if (lang !== 'vi') return Promise.resolve();
  adminWanted = true;
  admin ??= Promise.all([loadLanguage(), import('./i18n-vi-admin')]).then(([, m]) => { Object.assign(VI, m.VI_ADMIN); }, (e) => { admin = null; throw e; });
  return admin;
}

/** Change the language in place: the words load first (English stays until they are here), then
 *  everything that reads `useLang` re-renders. Code outside React can listen to `isodraw:language`. */
export async function switchLanguage(next: Lang): Promise<void> {
  if (next === lang) return;
  const before = lang;
  lang = next;
  try { await loadLanguage(); if (adminWanted) await loadAdminLanguage(); }
  catch (e) { lang = before; throw e; }
  try { document.documentElement.lang = next; } catch { /* no document (tests) */ }
  for (const fn of [...listeners]) fn();
  try { dispatchEvent(new CustomEvent('isodraw:language', { detail: next })); } catch { /* no window (tests) */ }
}
export const subscribeLang = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** Re-render the calling component when the language changes; returns the language. */
export const useLang = (): Lang => useSyncExternalStore(subscribeLang, getLang, getLang);

/** Translate a UI string (and optionally interpolate {placeholders}). */
export function t(s: string, vars?: Record<string, string | number>): string {
  if (import.meta.env?.DEV && lang === 'vi' && !ready) console.warn('[i18n] t() before the Vietnamese words loaded:', s);
  let out = lang === 'vi' ? (VI[s] ?? s) : s;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll('{' + k + '}', String(v));
  return out;
}

export { VI };

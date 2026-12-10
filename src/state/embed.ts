/** Embedded viewer: "/?share=<token>&embed=1" inside an <iframe> on another site (Confluence, an
 *  intranet page…). Read-only, minimal chrome, and it leaves this browser's own Iso Draw data alone:
 *  no autosave, no "last project", no UI-state writes, no guest account. */
export const EMBED = (() => {
  try { const q = new URLSearchParams(location.search); return q.get('embed') === '1' && q.has('share'); } catch { return false; }
})();

/** The same share link without &embed=1 — opens the full app in a new tab. */
export function fullAppUrl() {
  const u = new URL(location.href); u.searchParams.delete('embed'); return u.toString();
}

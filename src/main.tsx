import { escapeLayers } from './ui/escape';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createDocument } from './core/model';
import { handleKey, handleBrowserSave } from './state/commands';
import { deleteProject, readSession, restoreHistory, restoreLast, restoreSession, saveProject, startAutosave } from './state/persistence';
import { history, useEditor } from './state/store';
import { startMaintenanceWatch } from './state/maintenance';
import { initCloud, listCloud, openCloudProject, openProjectFromUrl, openShareFromUrl, scheduleSync, startCloudSync, syncNow, useCloud } from './state/cloud';
import { App } from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { loadLanguage, switchLanguage, t, useLang } from './i18n';
import './styles/app.css';
import { installErrorReporting } from './state/errorReport';
import { EMBED } from './state/embed';
import { installHydrator } from './collab/blobs';

installErrorReporting();

/** v1.39: a language switch re-renders the whole tree in place (nothing is remounted: the canvas, the
 *  camera, open panels and what is typed in them stay) */
function Root() { useLang(); return <App />; }
// whatever changes the setting (Settings, an account's preferences arriving) switches in place
useEditor.subscribe((s, prev) => {
  if (s.settings.language === prev.settings.language) return;
  void switchLanguage(s.settings.language).catch(() => useEditor.getState().notify(t('The language could not be loaded — check the connection and try again')));
});
// Capture registered popups before local React handlers or canvas shortcuts.
window.addEventListener('keydown', escapeLayers, true);

// Pictures are stored by key and filled in from the picture cache as documents arrive (v1.15)
installHydrator(useEditor, () => history.inTransaction);

// Database pages (DBML): edits on their canvas are written into their code. That sync loads with the
// first such page (opened, created, imported, or arriving from a collaborator).
{
  let loaded = false;
  const check = () => { if (!loaded && useEditor.getState().doc.pages.some((p) => p.dbml !== undefined)) { loaded = true; stop(); void import('./state/dbml'); } };
  const stop = useEditor.subscribe(check);
  check();
}

// Theme before anything paints: applying it from a React effect showed one unthemed frame first.
try { document.documentElement.dataset.theme = useEditor.getState().settings.theme; } catch { /* default theme */ }

/** Embedded viewer (/?share=…&embed=1 in an iframe): show the shared diagram read-only and touch
 *  nothing else — no restore, no autosave, no account, no guide. */
async function bootEmbed() {
  await loadLanguage().catch(() => undefined); // the words of the chosen language (English if they cannot load)
  const st = useEditor.getState();
  st.setDoc(createDocument(''));
  st.set({ readOnly: true, leftOpen: false, rightOpen: false, mode: '3d' });
  createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><Root /></ErrorBoundary></StrictMode>);
  await initCloud();
  if (!useCloud.getState().blocked) await openShareFromUrl();
  useEditor.getState().set({ readOnly: true, leftOpen: false, rightOpen: false });
}

async function boot() {
  if (EMBED) { await bootEmbed(); return; }
  // v1.23: the Vietnamese words are their own download, started while the modules loaded — wait for
  // them before anything is named or drawn (English if they cannot load)
  await loadLanguage().catch(() => undefined);
  const st = useEditor.getState();
  let restored = false;
  let note: string | undefined;
  try {
    const r = await restoreLast();
    if (r) {
      st.setDoc(r.doc); restored = true; note = r.note;
      restoreHistory(r.history, r.doc);
      st.set({ canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel });
      const session = readSession(r.doc.id);
      if (session) restoreSession(session);
    }
  } catch (e) { console.warn('restore failed', e); }
  if (!restored) {
    // first run: an empty project with one blank page (templates are one click away: "From template").
    // The old sample project (architecture + scaling + flowchart) only when asked for — demos and the
    // end-to-end tests set localStorage 'isodraw.sample' = '1'.
    let sample = false;
    try { sample = localStorage.getItem('isodraw.sample') === '1'; } catch { /* storage blocked */ }
    if (sample) {
      const doc = createDocument('E-commerce Platform Architecture');
      const { TEMPLATES } = await import('./core/templates'); // v1.36: not in the start-up download
      doc.pages = ['architecture', 'scaling', 'flowchart'].map((id) => { const t = TEMPLATES.find((x) => x.id === id)!; const p = t.build(); p.name = t.name; return p; });
      st.setDoc(doc);
    } else { const doc = createDocument(t('Untitled project')); doc.pages[0].name = t('Page 1'); st.setDoc(doc); }
  }
  // The first-run sample and a crash-recovered copy must have a real local
  // checkpoint before the toolbar can truthfully display “Saved”.
  try { st.set({ saveState: await saveProject(useEditor.getState().doc) }); }
  catch { st.set({ saveState: 'error' }); }
  const saver = startAutosave(800);
  // server (optional): session, shared links in the URL, continuous sync
  await initCloud();
  if (!useCloud.getState().blocked) { await openShareFromUrl(); await openProjectFromUrl(); }
  // the database first: a browser with nothing of its own (first visit, or just signed in / out)
  // opens the account's most recent project from the server instead of an empty one
  const blank = useEditor.getState().doc;
  if (!restored && useCloud.getState().status === 'signedIn' && blank.pages.length === 1 && !blank.pages[0].nodes.length && !useEditor.getState().readOnly) {
    try {
      const mine = (await listCloud()).filter((p) => p.id !== blank.id).sort((a, b) => b.updatedAt - a.updatedAt);
      if (mine.length) { await openCloudProject(mine[0].id); await deleteProject(blank.id).catch(() => undefined); }
    } catch { /* offline or no projects: keep the empty one */ }
  }
  startCloudSync();
  startMaintenanceWatch();
  void import('./state/org').then((m) => m.startOrgSync());
  if (useCloud.getState().status === 'signedIn' && !useEditor.getState().readOnly) scheduleSync(500);
  document.addEventListener('keydown', handleBrowserSave, true);
  addEventListener('keydown', handleKey);
  addEventListener('isodraw:save', () => { void saver.flush().then(async () => {
    const state = useEditor.getState().saveState;
    if (state === 'error') { useEditor.getState().notify('Local save failed'); return; }
    await syncNow();
    useEditor.getState().notify(state === 'local' ? 'Recovery copy saved; IndexedDB unavailable'
      : useCloud.getState().sync === 'error' ? 'Saved locally; cloud sync failed'
        : useCloud.getState().sync === 'conflict' ? 'Saved locally; resolve the cloud conflict' : 'Saved locally');
  }); });
  createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><Root /></ErrorBoundary></StrictMode>);
  if (note) setTimeout(() => useEditor.getState().notify(t(note!)), 300);
  // first run: a four-step introduction (v1.28; the full guide stays under ? and ⋯ → Help)
  try { if (!useCloud.getState().blocked && !localStorage.getItem('isodraw.guideSeen')) { localStorage.setItem('isodraw.guideSeen', '1'); setTimeout(() => { if (!useCloud.getState().blocked && !useEditor.getState().dialog) useEditor.getState().set({ dialog: 'intro' }); }, 700); } } catch { /* storage blocked */ }
}
void boot();

// PWA: offline app shell. Only in production builds — the dev server would fight the cache.
if ((import.meta as unknown as { env?: { PROD?: boolean } }).env?.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}


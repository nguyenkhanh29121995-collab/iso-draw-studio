/* Iso Draw Studio service worker — the app offline / as an installed app.
 * - install: the app shell and EVERY file of the build (precache.json, written by vite.config.ts), so
 *   parts never opened before (database panel, dialogs, exporters) also work offline;
 * - activate: older caches go, and so do files of earlier builds;
 * - /api/* and WebSocket upgrades are never touched; navigations go to the network first and fall
 *   back to the stored page; other same-origin GETs are served from the cache and refreshed behind. */
const CACHE = 'isodraw-shell-v3';
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png'];

async function buildFiles() {
  try {
    const res = await fetch('/precache.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const list = await res.json();
    return Array.isArray(list.files) ? list.files.filter((f) => typeof f === 'string' && f.startsWith('/')) : [];
  } catch { return []; }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    // one missing file must not stop the rest (or the worker): fetch them one by one
    const files = await buildFiles();
    await Promise.allSettled(files.map((f) => cache.add(f)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    // hashed files of earlier builds pile up otherwise
    const files = new Set(await buildFiles());
    if (files.size) {
      const cache = await caches.open(CACHE);
      for (const req of await cache.keys()) {
        const path = new URL(req.url).pathname;
        if (path.startsWith('/assets/') && !files.has(path)) await cache.delete(req);
      }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/precache.json') return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('/', copy)).catch(() => undefined); }
      return res;
    }).catch(() => caches.match('/')));
    return;
  }
  event.respondWith(caches.match(req, { ignoreSearch: url.pathname.startsWith('/assets/') }).then((cached) => {
    const fresh = fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined); }
      return res;
    }).catch(() => cached);
    // hashed build files never change: no need to fetch them again
    if (cached && url.pathname.startsWith('/assets/')) return cached;
    return cached ?? fresh;
  }));
});

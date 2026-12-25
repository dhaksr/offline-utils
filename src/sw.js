/* Keeps a copy of every page so that they open without internet. */
const CACHE = 'offline-utils-__VERSION__';
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('offline-utils-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Saved files are always answered from the saved copy, so that a set of files
// belongs together. A new version arrives with a new copy of this file.
// Map tiles come from another address and are kept by the map itself.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url), home = self.registration.scope;
  let key = url.origin + url.pathname;
  if (!key.startsWith(home)) return;
  key = key.replace(/index\.html$/, '');
  if (key.endsWith('/map')) { e.respondWith(Response.redirect(key + '/')); return; }
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => {
    if (hit) return hit;
    // Letters of a script the map has no drawings for: leave them blank.
    if (key.includes('/fonts/')) return new Response(new ArrayBuffer(0));
    return fetch(e.request);
  }));
});

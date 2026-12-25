/* Keeps a copy of every page so that they open without internet. */
const CACHE = 'offline-utils-b4cb457fac';
const FILES = ["icons/map-180.png","icons/map-192.png","icons/map-512.png","./","map/app.js","map/cities.json","map/fonts/Noto%20Sans%20Regular/0-255.pbf","map/fonts/Noto%20Sans%20Regular/1024-1279.pbf","map/fonts/Noto%20Sans%20Regular/11264-11519.pbf","map/fonts/Noto%20Sans%20Regular/11520-11775.pbf","map/fonts/Noto%20Sans%20Regular/1280-1535.pbf","map/fonts/Noto%20Sans%20Regular/1536-1791.pbf","map/fonts/Noto%20Sans%20Regular/1792-2047.pbf","map/fonts/Noto%20Sans%20Regular/2048-2303.pbf","map/fonts/Noto%20Sans%20Regular/2304-2559.pbf","map/fonts/Noto%20Sans%20Regular/256-511.pbf","map/fonts/Noto%20Sans%20Regular/2560-2815.pbf","map/fonts/Noto%20Sans%20Regular/2816-3071.pbf","map/fonts/Noto%20Sans%20Regular/3072-3327.pbf","map/fonts/Noto%20Sans%20Regular/3328-3583.pbf","map/fonts/Noto%20Sans%20Regular/3584-3839.pbf","map/fonts/Noto%20Sans%20Regular/3840-4095.pbf","map/fonts/Noto%20Sans%20Regular/4096-4351.pbf","map/fonts/Noto%20Sans%20Regular/41984-42239.pbf","map/fonts/Noto%20Sans%20Regular/42240-42495.pbf","map/fonts/Noto%20Sans%20Regular/42496-42751.pbf","map/fonts/Noto%20Sans%20Regular/42752-43007.pbf","map/fonts/Noto%20Sans%20Regular/43008-43263.pbf","map/fonts/Noto%20Sans%20Regular/43264-43519.pbf","map/fonts/Noto%20Sans%20Regular/4352-4607.pbf","map/fonts/Noto%20Sans%20Regular/43520-43775.pbf","map/fonts/Noto%20Sans%20Regular/43776-44031.pbf","map/fonts/Noto%20Sans%20Regular/4608-4863.pbf","map/fonts/Noto%20Sans%20Regular/4864-5119.pbf","map/fonts/Noto%20Sans%20Regular/512-767.pbf","map/fonts/Noto%20Sans%20Regular/5888-6143.pbf","map/fonts/Noto%20Sans%20Regular/6144-6399.pbf","map/fonts/Noto%20Sans%20Regular/6400-6655.pbf","map/fonts/Noto%20Sans%20Regular/64256-64511.pbf","map/fonts/Noto%20Sans%20Regular/65024-65279.pbf","map/fonts/Noto%20Sans%20Regular/6656-6911.pbf","map/fonts/Noto%20Sans%20Regular/6912-7167.pbf","map/fonts/Noto%20Sans%20Regular/7168-7423.pbf","map/fonts/Noto%20Sans%20Regular/7424-7679.pbf","map/fonts/Noto%20Sans%20Regular/768-1023.pbf","map/fonts/Noto%20Sans%20Regular/7680-7935.pbf","map/fonts/Noto%20Sans%20Regular/7936-8191.pbf","map/fonts/Noto%20Sans%20Regular/8192-8447.pbf","map/fonts/Noto%20Sans%20Regular/8448-8703.pbf","map/fonts/Noto%20Sans%20Regular/8704-8959.pbf","map/fonts/Noto%20Sans%20Regular/9216-9471.pbf","map/fonts/Noto%20Sans%20Regular/9472-9727.pbf","map/fonts/Noto%20Sans%20Regular/9728-9983.pbf","map/","map/manifest.webmanifest","map/maplibre-gl-worker.mjs","map/maplibre-gl.css","map/maplibre-gl.mjs","map/style.css","map/worker.js"];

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

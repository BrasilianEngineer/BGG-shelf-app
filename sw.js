// Game Shelf service worker.
// - App shell: precached, served cache-first, refreshed in the background.
// - Box art from BGG's image CDN: cache-first runtime cache.
// - BGG API calls: always network (never cached here; data lives in IndexedDB).
const VERSION = 'v3';
const SHELL = `game-shelf-shell-${VERSION}`;
const IMAGES = 'game-shelf-images';
const SHELL_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/bgg.js', 'js/csv.js', 'js/store.js', 'js/sync.js',
  'fonts/inter-latin.woff2', 'fonts/space-grotesk-latin.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('game-shelf-shell-') && key !== SHELL) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Box art shown by <img> (no-cors). CORS requests from the sync's image
  // downsizer go straight to the network so they never get an opaque copy.
  if (url.hostname.endsWith('geekdo-images.com') && req.mode !== 'cors') {
    e.respondWith(cacheFirst(req, IMAGES));
    return;
  }
  if (url.origin !== self.location.origin) return;   // API and anything else: browser default

  if (req.mode === 'navigate') {
    e.respondWith(staleWhileRevalidate(new Request(new URL('index.html', self.registration.scope)), SHELL));
    return;
  }
  e.respondWith(staleWhileRevalidate(req, SHELL));
});

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req, { ignoreSearch: true });
  const fresh = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await fresh) || new Response('Offline', { status: 503 });
}

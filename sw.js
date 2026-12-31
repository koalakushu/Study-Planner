/* Bump VERSION on every deploy so old cached files are removed. */
const VERSION = 'study-planner-v3.0.0';
const SHELL = ['./', './index.html', './styles.css', './engine.js', './app.js', './manifest.webmanifest',
  './schools-v2.json', './schools-manifest-v2.json', './icon-180.png', './icon-192.png', './icon-512.png'];
const CDNS = ['https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  /* only our own caches: other sites on the same github.io origin keep theirs */
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('study-planner-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const local = url.origin === self.location.origin;
  if (!local && !CDNS.includes(url.origin)) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    if (!local) {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    }
    /* own files: newest from the network, cached copy when offline */
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' && await cache.match('./index.html'));
      if (hit) return hit;
      throw err;
    }
  })());
});

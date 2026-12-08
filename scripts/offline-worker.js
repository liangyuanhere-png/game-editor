// The build supplies FILES and VERSION from the exact contents of this release.
const base = new URL(self.registration.scope);
const prefix = 'game-editor-offline:' + base.pathname + ':';
const cacheName = prefix + VERSION;
const assets = new Set(FILES.map(file => new URL(file, base).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...assets].map(url => new Request(url, {cache:'reload'})))
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin === base.origin && url.pathname === base.pathname) {
    url.pathname += 'index.html';
  }
  url.hash = '';
  url.search = '';
  if (!assets.has(url.href)) return;
  event.respondWith(caches.open(cacheName).then(cache => cache.match(url.href))
    .then(response => response || fetch(event.request)));
});

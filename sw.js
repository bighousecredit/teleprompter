// Red primero; si no hay señal, usa la última copia guardada.
const CACHE = 'teleprompter';
const BASE = ['./', 'style.css', 'app.js', 'dividir.js', 'video.js', 'rodar.js', 'lib/mediabunny.js', 'manifest.webmanifest', 'icono-180.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && r.status === 200) { const copia = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copia))); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

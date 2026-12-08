/* Service worker: la app funciona sin internet. Sube CACHE si cambias archivos. */
const CACHE = 'finanzas-cota-v4';
const ASSETS = [
  './', './index.html', './styles.css', './db.js', './calc.js', './app.js', './sync.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png'
];
const CDN = ['https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js', 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(async c => {
    await c.addAll(ASSETS);
    await Promise.all(CDN.map(u => fetch(new Request(u, { mode: 'no-cors' })).then(r => c.put(u, r)).catch(() => {})));
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Red primero (para recibir actualizaciones) y, si no hay internet, caché.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Librerías externas: primero caché (funcionan sin internet)
  if (CDN.includes(e.request.url)) {
    e.respondWith(caches.match(e.request.url).then(r => r || fetch(e.request).then(res => { const c = res.clone(); caches.open(CACHE).then(x => x.put(e.request.url, c)); return res; })));
    return;
  }
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});

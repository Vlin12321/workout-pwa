// 離線用：先回快取（健身房訊號不穩），同時在背景抓新版更新快取 → 下次開啟就是新版。
// 改了檔案清單或想強制換新時，把 CACHE 的版本號跟著 js/version.js 一起改。
const CACHE = 'workout-pwa-v0.3.0';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './js/app.js', './js/version.js', './js/program.js',
  './js/library.js', './js/names.js', './js/store.js', './js/sync.js', './js/firebase-config.js',
  './js/engine/parse.js', './js/engine/csv.js', './js/engine/progression.js', './js/engine/stats.js', './js/engine/parts.js', './js/engine/review.js', './js/engine/trend.js',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
];

self.addEventListener('install', e => {
  // cache: 'reload' 繞過 HTTP 快取（Pages 送 max-age=600），確保裝進新快取的是新版檔案
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('workout-pwa-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: true });
    const fresh = fetch(req).then(res => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    if (cached) { e.waitUntil(fresh); return cached; }
    return (await fresh) || (await cache.match('./index.html')) || Response.error();
  }));
});

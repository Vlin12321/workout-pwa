// 離線用：App 自己的檔案一律回快取（健身房訊號不穩），不在背景逐檔更新——下載到一半斷線會變成新舊檔案混用、整頁打不開。
// 更新只靠換 CACHE 版本號：新版全部下載完才切換。所以每次改版都要跟 js/version.js 一起改，不改手機就收不到新版。
const CACHE = 'workout-pwa-v0.3.3';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './js/app.js', './js/version.js', './js/program.js',
  './js/library.js', './js/names.js', './js/store.js', './js/sync.js', './js/firebase-config.js',
  './js/engine/parse.js', './js/engine/csv.js', './js/engine/progression.js', './js/engine/stats.js', './js/engine/parts.js', './js/engine/review.js', './js/engine/trend.js', './js/engine/backup.js',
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
    if (cached) return cached;
    const fresh = await fetch(req).catch(() => null);
    // 首頁只拿來頂替「開頁面」，不能頂替程式檔（拿到 HTML 會整頁打不開）
    return fresh || (req.mode === 'navigate' && await cache.match('./index.html')) || Response.error();
  }));
});

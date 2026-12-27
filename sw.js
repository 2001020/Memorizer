// 离线缓存。VERSION 由 npm run stamp 根据文件内容生成，不要手改
const VERSION = '88c5723a644b';
const CACHE = `memorizer-${VERSION}`;
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable.png', './icons/apple-touch-icon.png',
  './textures/block-noise.png', './textures/spark.png',
  './js/app.js', './js/fsrs.js', './js/noise.js', './js/samples.js', './js/session.js', './js/speech.js', './js/store.js', './js/text.js', './js/ui.js',
  './js/views/editor.js', './js/views/library.js', './js/views/progress.js', './js/views/settings.js', './js/views/study.js', './js/views/today.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('memorizer-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'activate') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) =>
      (await cache.match(e.request.mode === 'navigate' ? './index.html' : e.request, { ignoreSearch: true })) || fetch(e.request)),
  );
});

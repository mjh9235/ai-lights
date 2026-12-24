const CACHE_NAME = 'ai-traffic-light-v18';
const ASSETS = [
  './',
  './index.html',
  './teacher/',
  './teacher/index.html',
  './student/',
  './student/index.html',
  './css/styles.css?v=20261224-3',
  './js/config.js',
  './js/sync-engine.js',
  './js/audio.js',
  './js/portal.js?v=20261222-2',
  './js/student.js?v=20261222-2',
  './js/app.js?v=20261224-3',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;
  if (url.includes('firebaseio.com') || url.includes('firebasedatabase.app')) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// sw.js — 오프라인 지원 서비스 워커 (네트워크 우선)
// ?v=N 이 붙은 주소로 요청해도 저장해 둔 화면 파일을 찾을 수 있게 ignoreSearch 로 맞춘다.
// Supabase(다른 출처) 요청은 캐시하지 않고 그대로 보낸다.
const CACHE = 'am-v13';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './pay.js',
  './lock.js',
  './store.js',
  './sync.js',
  './seed.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon-180.png',
  './icons/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(ASSETS.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((hit) => {
          if (hit) return hit;
          if (req.mode === 'navigate') return caches.match('./index.html', { ignoreSearch: true });
          return Response.error();
        })
      )
  );
});

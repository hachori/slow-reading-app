// 인터넷이 없어도 앱을 열고 읽은 수업을 다시 볼 수 있게 화면 파일만 보관한다.
// 책과 수업은 IndexedDB에 있고, 구글로 보내는 요청은 건드리지 않는다.
const CACHE = 'slow-reading-v2';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png',
  ...['main', 'ui', 'engine', 'core', 'api', 'prompts', 'store'].map((n) => `js/${n}.js`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

// hachori.github.io의 다른 앱과 저장 공간을 함께 쓰므로 이 앱의 옛 보관함만 지운다.
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('slow-reading-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) e.respondWith(newest(e.request));
  else if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') e.respondWith(kept(e.request));
});

async function newest(req) {
  const cache = await caches.open(CACHE);
  try {
    // GitHub Pages는 10분 동안 옛 파일을 쓰게 하므로 매번 새것이 있는지 묻는다.
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) await cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

async function kept(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') await cache.put(req, res.clone());
  return res;
}

// 離線快取：程式本體預先快取；Claude SDK（jsDelivr）與字型首次使用後快取
importScripts('version.js');
const VERSION = `tk-${self.TK_VERSION?.version || 'dev'}`;
const RUNTIME = 'tk-cdn';
const SHELL = [
  './', 'index.html', 'version.js', 'icon.svg', 'manifest.webmanifest',
  'assets/style.css', 'assets/app.js', 'assets/ui.js', 'assets/data.js', 'assets/store.js', 'assets/ai.js', 'assets/docs.js', 'assets/ai-gemini.js', 'assets/ai-openai.js', 'assets/ai-anthropic.js', 'assets/rates.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== RUNTIME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // 固定版本的 CDN 套件與手寫字型：快取優先（離線也能用）
  if (['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) {
    e.respondWith(caches.open(RUNTIME).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }));
    return;
  }

  // 本站檔案：網路優先（拿到最新版），離線時用快取
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          // 要在回傳前同步 clone：等 caches.open 完成時，頁面可能已讀完 body，再 clone 會失敗
          if (res.ok) {
            const copy = res.clone();
            e.waitUntil(caches.open(VERSION).then((c) => c.put(e.request, copy)));
          }
          return res;
        })
        .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
    );
  }
});

// Keep a complete release together until the previous clients close.
const ROOT = new URL('./', self.location.href);
const PREFIX = 'kobun-notebook-pwa-' + ROOT.pathname + ':';
const CACHE = PREFIX + 'gradient-96f5aa6f3713ace5';
const SHELL = ['index.html','manifest.webmanifest','icon-v2-192.png','icon-v2-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(SHELL.map(p => new Request(new URL(p, ROOT), {cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))));
});
self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  const path = url.pathname.slice(ROOT.pathname.length);
  const nav = req.mode === 'navigate' && (path === '' || path === 'index.html');
  if (!nav && (path === 'index.html' || !SHELL.includes(path))) return;
  const key = new URL(nav ? 'index.html' : path, ROOT).href;
  event.respondWith((async () => {
    try {
      const cached = await (await caches.open(CACHE)).match(key);
      if (cached && cached.ok) {
        // Cloudflare may redirect index.html to /. Navigation requests use manual
        // redirect mode and cannot accept an already-followed redirect response.
        return nav && cached.redirected
          ? new Response(cached.body, {status:cached.status, statusText:cached.statusText, headers:cached.headers})
          : cached;
      }
    } catch {}
    try {
      // Preserve the original request's navigation and redirect mode on a cache miss.
      return await fetch(req);
    }
    catch { return new Response('オフラインで開けません。接続後に再度お試しください。', {status:503, headers:{'Content-Type':'text/plain; charset=utf-8'}}); }
  })());
});

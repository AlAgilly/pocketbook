// Offline cache. Bump CACHE when app files change.
const CACHE = "pocketbook-v11";
const ASSETS = ["./", "index.html", "styles.css", "app.js", "engine.js", "store.js", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png", "icons/icon-32.png", "icons/icon-16.png", "icons/maskable-512.png"];
const CDN = ["https://cdn.jsdelivr.net/", "https://cdn.sheetjs.com/"];

self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = e.request.url;
  if (e.request.method !== "GET" || url.includes("api.github.com")) return;
  if (CDN.some(c => url.startsWith(c))) {   // libraries: cache first (versioned URLs)
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })));
    return;
  }
  if (new URL(url).origin !== location.origin) return;
  // app files: network first so updates arrive, cache when offline
  e.respondWith(fetch(e.request).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
});

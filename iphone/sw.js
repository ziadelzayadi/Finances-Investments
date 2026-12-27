// Offline support for the iPhone app: files come from the network when online (so updates
// show up) and from this phone's cache when offline. Your spending data is never stored here.
const CACHE = "my-spending-iphone-v1";
const A = "../sms-spending-app/app/src/main/assets/";
const FILES = ["./", "index.html", "ios.js", "ios.css", "manifest.webmanifest", "apple-touch-icon.png", "icon-192.png",
  A + "style.css", A + "parser.js", A + "app.js"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("my-spending-iphone") && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then(r => {
      const copy = r.clone();
      if (r.ok) caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(m => m || caches.match("index.html")))
  );
});

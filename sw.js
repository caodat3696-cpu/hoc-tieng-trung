/* Service worker: luôn lấy bản mới nhất từ mạng (bỏ qua cache HTTP), chỉ dùng bản lưu khi mất mạng. */
const C = "hanyu-v6";
const FILES = ["./", "index.html", "styles.css", "app.js", "ai.js", "data/lessons.js", "data/basics.js", "data/stories.js", "icon.svg", "manifest.webmanifest"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).catch(() => {})); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(fetch(req, { cache: "no-store" }).then(r => {
    if (r.ok) { const cp = r.clone(); caches.open(C).then(c => c.put(req, cp)); }
    return r;
  }).catch(() => caches.match(req, { ignoreSearch: true })));
});

// Keeps the guide usable with a weak signal. Pages and scripts: fresh copy first, saved copy if offline.
// Photos: saved copy first. Change V when you want every phone to drop its saved copies.
const V = "baanrak-v2-3";
const CORE = ["./", "index.html", "app.css", "font.css", "app.js", "places.js", "manifest.json", "icon-192.png", "icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
const keep = (req, res) => { if (res && res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(req, c)); } return res; };
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (u.pathname.includes("/img/")) e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(n => keep(e.request, n))));
  else e.respondWith(fetch(e.request).then(n => keep(e.request, n)).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
});

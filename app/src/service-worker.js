// Keeps the app itself on the device, so it opens with no connection. Scores and marks are kept by the app (src/data).
// vite.config.ts fills in the two names in capitals.
const CACHE = "score-viewer-__VERSION__";
const FILES = __FILES__;

self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith("score-viewer-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/api/")) return;
  e.respondWith(e.request.mode === "navigate"
    // the newest page when there is a connection, and the kept one when there isn't
    ? fetch(e.request).catch(() => caches.match(new URL(".", self.registration.scope)))
    : caches.match(e.request, { ignoreSearch: true }).then((kept) => kept ?? fetch(e.request)));
});

const cachePrefix = `lmc-offline:${self.registration.scope}:`;
const cacheName = `${cachePrefix}v1`;
const offlineUrl = new URL("offline.html", self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.add(offlineUrl)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(cachePrefix) && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode !== "navigate" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request, { cache: "no-store" }).catch(async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(offlineUrl)) || Response.error();
  }));
});

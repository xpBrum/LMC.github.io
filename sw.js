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

self.addEventListener("push", (event) => {
  let kind;
  try {
    kind = event.data?.json()?.kind;
  } catch (error) {
    console.error("Notificação push inválida.", error);
  }
  const body = kind === "reminder"
    ? "Há um atendimento programado em aproximadamente 30 minutos."
    : kind === "test" ? "Notificações ativadas neste dispositivo." : "A agenda ou a disponibilidade foi alterada.";
  event.waitUntil(self.registration.showNotification("LMC", {
    body,
    icon: new URL("pwa-icon-v2-192.png", self.registration.scope).href,
    badge: new URL("pwa-icon-v2-192.png", self.registration.scope).href,
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL("LMC.html", self.registration.scope).href;
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = clients.find((client) => client.url.startsWith(self.registration.scope));
    if (existing) return existing.focus();
    return self.clients.openWindow(target);
  })());
});

// REYA PWA service worker. This first version enables app installation
// without caching checkout, account, admin, or order data.
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// Service Worker - Clears old caches without intercepting fetch requests
// (Intercepting fetch breaks Android WebViewClient.shouldInterceptRequest for HLS proxies)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

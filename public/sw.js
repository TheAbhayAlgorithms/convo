const CACHE_NAME = 'convo-static-v6';
const STATIC_ASSETS = [
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/notification-badge.png',
  '/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API routes, messages, attachments, or private avatars
  if (url.pathname.startsWith('/api/')) return;

  const isStaticAsset =
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/brand/') ||
    url.pathname === '/icon.svg' ||
    url.pathname === '/favicon.ico' ||
    url.pathname === '/apple-touch-icon.png' ||
    url.pathname === '/icon-192.png' ||
    url.pathname === '/icon-512.png' ||
    url.pathname === '/icon-maskable-512.png' ||
    url.pathname === '/notification-badge.png' ||
    url.pathname === '/og-image.png' ||
    url.pathname === '/logo.png' ||
    url.pathname === '/manifest.webmanifest';

  if (!isStaticAsset) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      });
    })
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: 'Convo', body: event.data.text() };
  }
  const title = payload.title || 'Convo';
  const body = payload.body || 'New message';
  const target = payload.target || null;
  const tag = target ? `${target.type}:${target.id}` : 'convo-msg';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const hasVisibleClient = clientList.some((c) => c.visibilityState === 'visible');
      if (hasVisibleClient) {
        return;
      }
      return self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/notification-badge.png',
        tag,
        renotify: true,
        data: { target },
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification?.data?.target || null;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if (target) {
            client.postMessage({ type: 'NOTIFICATION_CLICK', target });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        const url = target
          ? `/?targetType=${encodeURIComponent(target.type)}&targetId=${encodeURIComponent(target.id)}`
          : '/';
        return self.clients.openWindow(url);
      }
    })
  );
});

// Idle Party RPG service worker — app-shell caching + Web Push.
//
// Scope is intentionally narrow: only the HTML shell and Vite's hashed
// /assets/* build output are cached. Game state (WS traffic), /api/*, /auth/*
// and admin-editable artwork mounts (/item-artwork, /monster-artwork, ...)
// are never intercepted, so nothing here can ever serve stale game content.
const CACHE_NAME = 'idle-party-shell-v1';
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {})),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Pages the server makes itself, such as an unsubscribe link's, are never kept.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return;

  if (req.mode === 'navigate') {
    // Network-first for the HTML shell — players always get the latest build.
    // The cached copy is only an offline fallback.
    event.respondWith(
      fetch(req)
        .then((res) => {
          // An address with parameters is a one-off, such as a tapped notification's.
          if (!url.search) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached ?? caches.match('/'))),
    );
    return;
  }

  // Cache-first for Vite's hashed build output — safe since the filename
  // changes whenever the content does.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => cached ?? fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        return res;
      })),
    );
  }
});

// --- Web Push ---

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data;
  try {
    data = event.data.json();
  } catch {
    return;
  }
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Idle Party RPG', {
      body: data.body ?? '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { id: data.id, eventKey: data.eventKey },
      ...(data.tag ? { tag: data.tag, renotify: true } : {}),
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openGame(event.notification.data ?? {}));
});

/** Hands the notification to a game window that is open, or opens one. The page checks both values and picks the screen. */
async function openGame({ id, eventKey }) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // Not the World Manager or the privacy notice: they can't show a notification.
  const game = windows.find((client) => new URL(client.url).pathname === '/');
  if (game) {
    if (id && eventKey) game.postMessage({ type: 'open_notification', id, eventKey });
    return game.focus();
  }
  const query = id && eventKey ? `?${new URLSearchParams({ notif: id, event: eventKey })}` : '';
  return self.clients.openWindow(`/${query}`);
}

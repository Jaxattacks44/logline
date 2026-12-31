// Network first, cached copy when offline. API calls are never cached.
// The build stamps each deploy here, which is how installed apps notice a new version.
const CACHE = 'logline-v6';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.json', 'favicon.ico', 'js/app.js', 'js/store.js', 'js/env.js', 'js/push.js', 'js/people.js', 'js/recap.js', 'js/wraps.js', 'js/share.js', 'js/backup.js', 'js/constants.js', 'js/dates.js', 'js/sample.js', 'icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data?.json() || {}; } catch { data = { body: e.data?.text() }; }
  // iOS requires every push to show a notification.
  e.waitUntil(self.registration.showNotification(data.title || 'Logline', {
    body: data.body || '', icon: '/icons/icon-192.png', tag: data.tag, data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  let url = new URL(e.notification.data?.url || '/', self.location.origin);
  if (url.origin !== self.location.origin) url = new URL('/', self.location.origin);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    const open = list[0];
    if (!open) return self.clients.openWindow(url.href);
    await open.focus();
    if (open.url !== url.href) await open.navigate(url.href).catch(() => {});
  }));
});

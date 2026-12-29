// Only over HTTPS (browsers allow a service worker nowhere else). It keeps the app's own files, so opening Orbit while
// the Mac is asleep shows the app saying so instead of a browser error. Always the network first, so a change to Orbit
// shows at once. Nothing under /api/ is ever kept: no messages, mail or photos stay on the phone.
const CACHE = 'orbit-app-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), key = url.pathname;
    const net = fetch(e.request).then((r) => { if (r.ok && r.status === 200) cache.put(key, r.clone()).catch(() => {}); return r; });
    net.catch(() => {});
    const had = await cache.match(key);
    if (!had) return net;
    // a sleeping Mac doesn't refuse, it just never answers: after four seconds the kept copy is used
    return Promise.race([net.catch(() => had), new Promise((ok) => setTimeout(() => ok(had), 4000))]);
  })());
});

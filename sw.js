// Hors connexion : le réseau d'abord, la copie en secours.
const N = 'd365-local', F = ['./', 'index.html', 'style.css', 'app.js', 'apple.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(N).then(c => c.addAll(F.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('d365-') && x !== N).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('push', e => e.waitUntil(self.registration.showNotification('C’est l’heure', { icon: 'icon-192.png', tag: 'd365', renotify: true, lang: 'fr' })));
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => { if (!l[0]) return self.clients.openWindow('./'); l[0].postMessage('aujourdhui'); return l[0].focus(); })); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const copie = () => caches.open(N).then(c => c.match(e.request, { ignoreSearch: true }));
  const net = fetch(e.request.url, { cache: 'no-cache' }).then(async r => r.ok ? r : await copie() || r);
  const lent = new Promise(r => setTimeout(() => copie().then(c => c && r(c)), 3000));
  e.respondWith(Promise.race([net, lent]).catch(async () => await copie() || Response.error()));
});

/* El Camino — service worker (appli installable).
   Règle d'or : on ne met JAMAIS en cache les données vivantes (API, carte, admin, vidéo).
   Pages et scripts : le réseau d'abord (toujours à jour), la copie locale seulement si l'appareil est hors ligne.
   Images : copie locale immédiate, remise à jour en arrière-plan. */
const VERSION = 'ec-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));

const LIVE = /^\/(api\/|admin\/|site-data\.js$)/;
const MEDIA = /\.(mp4|webm|mov)$/i;

self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (LIVE.test(u.pathname) || MEDIA.test(u.pathname) || r.headers.has('range')) return;

  const isShell = r.mode === 'navigate' || /\.(html|js|css|webmanifest)$/i.test(u.pathname) || u.pathname === '/';
  if (isShell) {
    e.respondWith((async () => {
      try {
        const res = await fetch(r);
        if (res.ok) { const c = await caches.open(VERSION); c.put(r.mode === 'navigate' ? '/' : r, res.clone()); }
        return res;
      } catch {
        const c = await caches.open(VERSION);
        return (await c.match(r.mode === 'navigate' ? '/' : r)) || new Response('Vous êtes hors ligne. Reconnectez-vous pour voir El Camino.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(VERSION), hit = await c.match(r);
    const net = fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })());
});

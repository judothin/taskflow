/* Kordelo service worker — enables "Add to Home Screen" / installable PWA and
   makes the app shell resilient offline. Deliberately conservative:
   - Only ever touches same-origin GET requests. Supabase, Google Fonts and any
     other cross-origin traffic is passed straight through, untouched.
   - Navigations are network-first (so you always get fresh HTML when online),
     but a slow network gets 1.5s before the saved copy opens instead (the
     fresh one is saved for next time), and offline opens the saved copy.
   - Static assets (JS/CSS/images) are stale-while-revalidate for instant loads. */

// v3: drops sign-in answers that v2 cached by mistake (see below).
const CACHE = 'taskflow-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never intercept Supabase/fonts/etc.

  // The staleness check reads this to compare the deployed build against the
  // running one (see lib/appUpdate.js). Serving it from cache would have it
  // compare a build against itself and never detect an update.
  if (url.pathname === '/asset-manifest.json') return;

  // Sign-in (/neon-auth, relayed to Neon Auth) and the API functions answer
  // per person and per moment: never from a cache. A cached "who am I"
  // kept phones signed in without a fresh token, so they saw no data.
  if (url.pathname.startsWith('/neon-auth/') || url.pathname.startsWith('/api/')) return;

  // App navigations: the network, unless it's slow (1.5s) or offline: then
  // the saved shell, so a phone on a weak signal still opens at once.
  if (request.mode === 'navigate') {
    const network = fetch(request).then(async (fresh) => {
      if (fresh && fresh.ok) {
        const copy = fresh.clone();
        const cache = await caches.open(CACHE);
        await cache.put('/index.html', copy);
      }
      return fresh;
    });
    event.waitUntil(network.catch(() => {}));
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match('/index.html');
      if (!cached) return network.catch(() => Response.error());
      const slow = new Promise((resolve) => setTimeout(resolve, 1500, null));
      return (await Promise.race([network.catch(() => null), slow])) || cached;
    })());
    return;
  }

  // Static assets: serve from cache immediately, refresh in the background.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    const network = fetch(request)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') cache.put(request, res.clone());
        return res;
      })
      .catch(() => cached);
    return cached || network;
  })());
});

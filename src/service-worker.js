// Vite inserts the build manifest above this file. Use absolute URLs under
// the registration scope so other apps on the same Pages origin stay isolated.
const scope = self.registration.scope;
const cachePrefix = `slack-shark:${scope}:`;
const cacheName = cachePrefix + build.revision;
const absolute = path => new URL(path, scope).href;
const shell = build.shell.map(absolute);
const assets = new Set([...shell, ...build.optional.map(absolute)]);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(shell.map(url => new Request(url, { cache: 'reload' }))),
  ));
});

// Allow existing editors to finish with their own assets before retiring
// an old release. Never clear the user's projects or another app's cache.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function serveAsset(request) {
  const cache = await caches.open(cacheName);
  // Static, allowlisted build files have a single representation. CORS
  // module requests may carry a different Origin header than the installer.
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.status !== 206) {
    // A quota failure must not prevent the current conversion.
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  if (request.mode === 'navigate') {
    const url = new URL(request.url);
    url.search = url.hash = '';
    const index = absolute('index.html');
    if (url.href !== scope && url.href !== index) return;
    // Pick up new releases online and immediately reuse the installed HTML
    // when offline, including launches via a bookmarked query or fragment.
    const fromCache = () => caches.match(index, { cacheName, ignoreVary: true });
    event.respondWith(self.navigator.onLine === false ? fromCache() : fetch(request).catch(fromCache));
  } else if (assets.has(request.url)) {
    event.respondWith(serveAsset(request));
  }
});

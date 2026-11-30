/* Garde-fou de navigation Portail Scolarité Uu — bloque l'accès hors-ligne sans mettre en cache les données */
const GUARD_CACHE = 'portail-scolarite-guard-v1';
const FALLBACK_PAGE = './indisponible.html';
const GUARD_ASSETS = [FALLBACK_PAGE, './assets/logo-uu.jpg'];
const NAV_TIMEOUT_MS = 4500;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(GUARD_CACHE)
      .then((cache) => cache.addAll(GUARD_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('portail-scolarite-guard-') && k !== GUARD_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchNavigationWithTimeout(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAV_TIMEOUT_MS);
  return fetch(request, { cache: 'no-store', signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.pathname.includes('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetchNavigationWithTimeout(req)
        .then((response) => {
          if (response && response.status >= 500) {
            return caches.match(FALLBACK_PAGE).then((cached) => cached || response);
          }
          return response;
        })
        .catch(() =>
          caches.match(FALLBACK_PAGE).then(
            (cached) =>
              cached ||
              new Response('Service momentanément indisponible.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              })
          )
        )
    );
    return;
  }

  if (url.pathname.endsWith('/assets/logo-uu.jpg')) {
    event.respondWith(
      fetch(req).catch(() => caches.match('./assets/logo-uu.jpg'))
    );
  }
});

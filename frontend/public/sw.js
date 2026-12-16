/*
 * Carlin Dash service worker.
 *
 * Scope: app-shell caching only. API traffic (/api/*, /davi/*) is never
 * intercepted, so live quotes, auth and mutations always hit the network.
 * Bump VERSION whenever the PRECACHE list or caching strategy changes.
 */
const VERSION = "v4";
const SHELL_CACHE = `carlin-shell-${VERSION}`;
const RUNTIME_CACHE = `carlin-runtime-${VERSION}`;

const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/brand/carlin-glyph.svg",
  "/brand/carlin-wordmark.png",
  "/favicon.svg",
  "/icons/favicon-32.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  // Replaced at build time with the hashed JS/CSS bundle (see vite.config.ts),
  // so the very first visit is already enough to launch offline.
  "__PRECACHE_ASSETS__",
].flat();

const FONT_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: "reload" }));
            if (response.ok) {
              await cache.put(url, response);
            }
          } catch {
            // A missing optional asset must not abort the whole install.
          }
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              key.startsWith("carlin-") && key !== SHELL_CACHE && key !== RUNTIME_CACHE,
          )
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function handleNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = (await cache.match("/index.html")) || (await cache.match("/"));
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === "basic") {
      // Store the freshest shell under a stable key so every route works offline.
      await cache.put("/index.html", response.clone());
      return response;
    }
    return cached || response;
  } catch {
    if (cached) {
      return cached;
    }
    return new Response("Offline — the app shell has not been cached yet.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

function staleWhileRevalidate(event, request, cacheName) {
  const cachePromise = caches.open(cacheName);
  const network = cachePromise.then(async (cache) => {
    try {
      const response = await fetch(request);
      if (response && (response.ok || response.type === "opaque")) {
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return null;
    }
  });
  // Keep the worker alive long enough to finish the background refresh.
  event.waitUntil(network);

  event.respondWith(
    (async () => {
      const cache = await cachePromise;
      // Runtime cache first, then the precached shell (hashed bundles live there).
      const cached = (await cache.match(request)) || (await caches.match(request));
      if (cached) {
        return cached;
      }
      const fresh = await network;
      return fresh || new Response("", { status: 504, statusText: "Offline" });
    })(),
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }
  if (request.headers.has("range")) {
    return;
  }

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin) {
    const { pathname } = url;
    // Live data, webhooks and the worker script itself stay network-only.
    if (
      pathname.startsWith("/api/") ||
      pathname.startsWith("/davi/") ||
      pathname === "/sw.js"
    ) {
      return;
    }
  }

  // Page navigations: network first, fall back to the cached app shell offline.
  if (request.mode === "navigate" && sameOrigin) {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (sameOrigin || FONT_HOSTS.has(url.hostname)) {
    staleWhileRevalidate(event, request, RUNTIME_CACHE);
  }
});

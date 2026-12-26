/**
 * AVANA Pack Viewer Service Worker (Phase 1 — Hardened Offline Shell Only).
 *
 * Security & Caching Rules:
 * - Caches ONLY a single canonical App Shell (`/pack-viewer`) and public static assets.
 * - NEVER caches `/v1/*` API calls, authenticated requests, mutations, or cross-origin requests.
 * - NEVER caches responses with `Cache-Control: no-store` (in both precache and runtime caching).
 * - NEVER caches decrypted Protected Pack HTML, keys, passwords, or activation secrets.
 */

const CACHE_PREFIX = "avana-pack-viewer-shell-";
const CACHE_VERSION = "__AVANA_BUILD_HASH__";
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

const PRIMARY_SHELL_URL = "/pack-viewer";
const OPTIONAL_SHELL_ASSETS = [
  "/manifest.webmanifest",
  "/favicon.png",
  "/apple-touch-icon.png",
  "/brand/avana-logo.svg",
];

function hasNoStoreDirective(response) {
  if (!response || !response.headers || typeof response.headers.get !== "function") {
    return false;
  }
  const cacheControl = response.headers.get("cache-control");
  if (!cacheControl) return false;
  return cacheControl
    .split(",")
    .some((part) => part.trim().toLowerCase() === "no-store");
}

function isCacheableResponse(response) {
  if (!response || !response.ok) return false;
  if (response.type !== "basic") return false;
  if (hasNoStoreDirective(response)) return false;
  return true;
}

function isProtectedOrApiRequest(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith("/v1/")) return true;
  if (url.pathname.includes("/pack/export")) return true;
  if (url.pathname.includes("/protected-packs/")) return true;
  if (request.headers && request.headers.has("authorization")) return true;
  return false;
}

function isPackViewerNavigationPath(pathname) {
  return pathname === "/pack-viewer" || pathname.startsWith("/pack-viewer/");
}

function isStaticShellAsset(pathname) {
  return (
    pathname === "/manifest.webmanifest" ||
    pathname === "/favicon.png" ||
    pathname === "/apple-touch-icon.png" ||
    pathname.startsWith("/brand/")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        // Primary App Shell MUST succeed and be cacheable (no `no-store`); otherwise fail install.
        const shellResponse = await fetch(
          new Request(PRIMARY_SHELL_URL, { cache: "reload" }),
        );
        if (!shellResponse || !shellResponse.ok || shellResponse.type !== "basic") {
          throw new Error(
            `Failed to precache primary shell (${PRIMARY_SHELL_URL}): invalid response`,
          );
        }
        if (hasNoStoreDirective(shellResponse)) {
          throw new Error(
            `Refusing to precache primary shell (${PRIMARY_SHELL_URL}): Cache-Control contains no-store`,
          );
        }
        await cache.put(PRIMARY_SHELL_URL, shellResponse.clone());

        // Secondary public static assets are best-effort, still obeying Cache-Control: no-store.
        await Promise.allSettled(
          OPTIONAL_SHELL_ASSETS.map(async (asset) => {
            const response = await fetch(new Request(asset, { cache: "reload" }));
            if (isCacheableResponse(response)) {
              await cache.put(asset, response.clone());
            }
          }),
        );
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept or cache API calls, mutations, auth requests, or cross-origin requests.
  if (isProtectedOrApiRequest(request, url)) {
    return;
  }

  // Navigation requests under /pack-viewer (including trailing slash & query strings):
  // Network-first with canonical offline shell fallback.
  if (request.mode === "navigate" && isPackViewerNavigationPath(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (isCacheableResponse(response)) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(PRIMARY_SHELL_URL, response.clone());
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(PRIMARY_SHELL_URL)) || Response.error();
        }),
    );
    return;
  }

  // Public static shell assets: Cache-first with safe offline error handling.
  if (isStaticShellAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (isCacheableResponse(response)) {
            await cache.put(request, response.clone());
          }
          return response;
        } catch {
          return Response.error();
        }
      }),
    );
  }
});

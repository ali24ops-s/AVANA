import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isPackViewerSwEligiblePath,
  registerPackViewerServiceWorker,
} from "../lib/pwa/registerPackViewerSw.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, "../..");
const ORIGIN = "https://app.avana.local";

interface MockCacheEntry {
  body: string;
  status: number;
  type: ResponseType;
  headers: Record<string, string>;
}

function makeMockResponse(params: {
  body?: string;
  status?: number;
  type?: ResponseType;
  headers?: Record<string, string>;
}) {
  const status = params.status ?? 200;
  const ok = status >= 200 && status < 300;
  const type = params.type ?? "basic";
  const body = params.body ?? "";
  const lowerHeaders = new Map<string, string>();
  for (const [k, v] of Object.entries(params.headers ?? {})) {
    lowerHeaders.set(k.toLowerCase(), v);
  }
  const res = {
    ok,
    status,
    type,
    body,
    headers: {
      get: (name: string) => lowerHeaders.get(name.toLowerCase()) ?? null,
      has: (name: string) => lowerHeaders.has(name.toLowerCase()),
    },
    clone: () => makeMockResponse({ body, status, type, headers: params.headers }),
    text: async () => body,
  };
  return res;
}

function makeMockRequest(
  input: string,
  init?: { method?: string; mode?: string; headers?: Record<string, string>; cache?: string },
) {
  const url = input.startsWith("http") ? input : `${ORIGIN}${input}`;
  const lowerHeaders = new Map<string, string>();
  for (const [k, v] of Object.entries(init?.headers ?? {})) {
    lowerHeaders.set(k.toLowerCase(), v);
  }
  return {
    url,
    method: init?.method ?? "GET",
    mode: init?.mode ?? "cors",
    cache: init?.cache ?? "default",
    headers: {
      get: (name: string) => lowerHeaders.get(name.toLowerCase()) ?? null,
      has: (name: string) => lowerHeaders.has(name.toLowerCase()),
    },
  };
}

function loadServiceWorkerRuntime(params: {
  swCode?: string;
  version?: string;
  initialCaches?: Record<string, Record<string, MockCacheEntry>>;
  fetchHandler?: (req: ReturnType<typeof makeMockRequest>) => Promise<ReturnType<typeof makeMockResponse>>;
}) {
  const rawCode =
    params.swCode ??
    fs.readFileSync(path.join(webRoot, "public/pack-viewer-sw.js"), "utf-8");
  const code = params.version
    ? rawCode.replaceAll("__AVANA_BUILD_HASH__", params.version)
    : rawCode;

  const cacheStore = new Map<string, Map<string, ReturnType<typeof makeMockResponse>>>();
  for (const [cacheName, entries] of Object.entries(params.initialCaches ?? {})) {
    const m = new Map<string, ReturnType<typeof makeMockResponse>>();
    for (const [key, entry] of Object.entries(entries)) {
      m.set(key, makeMockResponse(entry));
    }
    cacheStore.set(cacheName, m);
  }

  const normalizeKey = (reqOrUrl: string | { url: string }) => {
    const raw = typeof reqOrUrl === "string" ? reqOrUrl : reqOrUrl.url;
    if (raw.startsWith(ORIGIN)) return raw.slice(ORIGIN.length) || "/";
    return raw;
  };

  const listeners = new Map<string, Array<(event: unknown) => void>>();
  let skipWaitingCalled = false;
  let clientsClaimCalled = false;

  const caches = {
    open: async (name: string) => {
      if (!cacheStore.has(name)) cacheStore.set(name, new Map());
      const map = cacheStore.get(name)!;
      return {
        put: async (key: string | { url: string }, response: ReturnType<typeof makeMockResponse>) => {
          map.set(normalizeKey(key), response);
        },
        match: async (key: string | { url: string }) => {
          return map.get(normalizeKey(key)) ?? undefined;
        },
        keys: async () => Array.from(map.keys()),
      };
    },
    keys: async () => Array.from(cacheStore.keys()),
    delete: async (name: string) => cacheStore.delete(name),
  };

  const fetchMock = vi.fn(async (req: string | ReturnType<typeof makeMockRequest>) => {
    const request = typeof req === "string" ? makeMockRequest(req) : req;
    if (params.fetchHandler) return params.fetchHandler(request);
    return makeMockResponse({ body: `ok:${normalizeKey(request)}` });
  });

  const MockResponse = Object.assign(
    function MockResponseCtor(body: string) {
      return makeMockResponse({ body });
    },
    {
      error: () => makeMockResponse({ body: "", status: 0, type: "error" }),
    },
  );

  const selfObj = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    skipWaiting: async () => {
      skipWaitingCalled = true;
    },
    clients: {
      claim: async () => {
        clientsClaimCalled = true;
      },
    },
  };

  vm.runInNewContext(code, {
    self: selfObj,
    caches,
    fetch: fetchMock,
    Request: makeMockRequest,
    Response: MockResponse,
    URL,
    Promise,
    Error,
  });

  return {
    cacheStore,
    fetchMock,
    didSkipWaiting: () => skipWaitingCalled,
    didClaimClients: () => clientsClaimCalled,
    dispatchInstall: async () => {
      const waitPromises: Array<Promise<unknown>> = [];
      for (const fn of listeners.get("install") ?? []) {
        fn({ waitUntil: (p: Promise<unknown>) => waitPromises.push(p) });
      }
      await Promise.all(waitPromises);
    },
    dispatchActivate: async () => {
      const waitPromises: Array<Promise<unknown>> = [];
      for (const fn of listeners.get("activate") ?? []) {
        fn({ waitUntil: (p: Promise<unknown>) => waitPromises.push(p) });
      }
      await Promise.all(waitPromises);
    },
    dispatchFetch: async (request: ReturnType<typeof makeMockRequest>) => {
      let intercepted = false;
      let responsePromise: Promise<ReturnType<typeof makeMockResponse>> | undefined;
      for (const fn of listeners.get("fetch") ?? []) {
        fn({
          request,
          respondWith: (p: Promise<ReturnType<typeof makeMockResponse>>) => {
            intercepted = true;
            responsePromise = Promise.resolve(p);
          },
        });
      }
      const response = responsePromise ? await responsePromise : undefined;
      return { intercepted, response };
    },
  };
}

describe("AVANA Pack Viewer — Phase 1 PWA & Offline Service Worker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("removes external Google Fonts dependency from index.html and links manifest.webmanifest", () => {
    const html = fs.readFileSync(path.join(webRoot, "index.html"), "utf-8");
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("fonts.gstatic.com");
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
  });

  it("provides a valid manifest.webmanifest pointing to real public assets", () => {
    const raw = fs.readFileSync(
      path.join(webRoot, "public/manifest.webmanifest"),
      "utf-8",
    );
    const manifest = JSON.parse(raw) as {
      name: string;
      short_name: string;
      start_url: string;
      scope: string;
      display: string;
      icons: Array<{ src: string }>;
    };

    expect(manifest.name).toBe("AVANA Pack");
    expect(manifest.short_name).toBe("AVANA");
    expect(manifest.start_url).toBe("/pack-viewer");
    expect(manifest.scope).toBe("/pack-viewer");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.length).toBeGreaterThan(0);

    for (const icon of manifest.icons) {
      const rel = icon.src.replace(/^\//, "");
      expect(fs.existsSync(path.join(webRoot, "public", rel))).toBe(true);
    }
  });

  it("installs a single canonical /pack-viewer shell (no duplicate /index.html) and skips no-store optional assets", async () => {
    const runtime = loadServiceWorkerRuntime({
      version: "abc123def456",
      fetchHandler: async (req) => {
        if (req.url.endsWith("/favicon.png")) {
          return makeMockResponse({
            body: "no-store-icon",
            headers: { "Cache-Control": "no-store, max-age=0" },
          });
        }
        return makeMockResponse({ body: `shell:${req.url}` });
      },
    });

    await runtime.dispatchInstall();
    const cache = runtime.cacheStore.get("avana-pack-viewer-shell-abc123def456");
    expect(cache).toBeDefined();
    expect(cache?.has("/pack-viewer")).toBe(true);
    expect(cache?.has("/index.html")).toBe(false);
    expect(cache?.has("/favicon.png")).toBe(false);
    expect(cache?.has("/manifest.webmanifest")).toBe(true);
    expect(cache?.has("/brand/avana-logo.svg")).toBe(true);
    expect(runtime.didSkipWaiting()).toBe(true);
  });

  it("fails install when primary /pack-viewer shell fails or returns Cache-Control: no-store", async () => {
    const failingShell = loadServiceWorkerRuntime({
      version: "fail-net",
      fetchHandler: async (req) => {
        if (req.url.endsWith("/pack-viewer")) {
          throw new Error("Network down");
        }
        return makeMockResponse({ body: "ok" });
      },
    });
    await expect(failingShell.dispatchInstall()).rejects.toThrow("Network down");
    expect(failingShell.didSkipWaiting()).toBe(false);

    const noStoreShell = loadServiceWorkerRuntime({
      version: "fail-nostore",
      fetchHandler: async (req) => {
        if (req.url.endsWith("/pack-viewer")) {
          return makeMockResponse({
            body: "<html>secret</html>",
            headers: { "Cache-Control": "private, no-store" },
          });
        }
        return makeMockResponse({ body: "ok" });
      },
    });
    await expect(noStoreShell.dispatchInstall()).rejects.toThrow("no-store");
    expect(
      noStoreShell.cacheStore.get("avana-pack-viewer-shell-fail-nostore")?.has("/pack-viewer"),
    ).toBe(false);
  });

  it("cleans up old shell cache versions on activate while preserving current version", async () => {
    const runtime = loadServiceWorkerRuntime({
      version: "newbuild0001",
      initialCaches: {
        "avana-pack-viewer-shell-oldbuild0001": { "/pack-viewer": { body: "old", status: 200, type: "basic", headers: {} } },
        "avana-pack-viewer-shell-newbuild0001": { "/pack-viewer": { body: "new", status: 200, type: "basic", headers: {} } },
        "unrelated-cache": { "/x": { body: "keep", status: 200, type: "basic", headers: {} } },
      },
    });

    await runtime.dispatchActivate();
    expect(runtime.cacheStore.has("avana-pack-viewer-shell-oldbuild0001")).toBe(false);
    expect(runtime.cacheStore.has("avana-pack-viewer-shell-newbuild0001")).toBe(true);
    expect(runtime.cacheStore.has("unrelated-cache")).toBe(true);
    expect(runtime.didClaimClients()).toBe(true);
  });

  it("serves cached shell offline for /pack-viewer, trailing slash, and query strings, and never caches no-store runtime responses", async () => {
    const runtime = loadServiceWorkerRuntime({
      version: "offline00001",
      initialCaches: {
        "avana-pack-viewer-shell-offline00001": {
          "/pack-viewer": { body: "<html>OFFLINE_SHELL</html>", status: 200, type: "basic", headers: {} },
        },
      },
      fetchHandler: async () => {
        throw new Error("Offline");
      },
    });

    for (const navPath of [
      "/pack-viewer",
      "/pack-viewer/",
      "/pack-viewer?licenseId=abc-123",
    ]) {
      const { intercepted, response } = await runtime.dispatchFetch(
        makeMockRequest(navPath, { mode: "navigate" }),
      );
      expect(intercepted).toBe(true);
      expect(await response?.text()).toBe("<html>OFFLINE_SHELL</html>");
    }

    // Online navigation with no-store MUST NOT overwrite cache
    const onlineNoStore = loadServiceWorkerRuntime({
      version: "nostore00001",
      initialCaches: {
        "avana-pack-viewer-shell-nostore00001": {
          "/pack-viewer": { body: "<html>CACHED_SAFE</html>", status: 200, type: "basic", headers: {} },
        },
      },
      fetchHandler: async () =>
        makeMockResponse({
          body: "<html>SENSITIVE_NO_STORE</html>",
          headers: { "Cache-Control": "no-store" },
        }),
    });
    const navRes = await onlineNoStore.dispatchFetch(
      makeMockRequest("/pack-viewer?licenseId=x", { mode: "navigate" }),
    );
    expect(await navRes.response?.text()).toBe("<html>SENSITIVE_NO_STORE</html>");
    const cachedAfter = onlineNoStore.cacheStore
      .get("avana-pack-viewer-shell-nostore00001")
      ?.get("/pack-viewer");
    expect(await cachedAfter?.text()).toBe("<html>CACHED_SAFE</html>");
  });

  it("never intercepts API, protected-pack, non-GET, auth-header, or cross-origin requests and handles offline static cache-miss safely", async () => {
    const runtime = loadServiceWorkerRuntime({
      version: "sec000000001",
      fetchHandler: async () => {
        throw new Error("Offline");
      },
    });

    const bypassRequests = [
      makeMockRequest("/v1/protected-packs/licenses/123/activate"),
      makeMockRequest("/v1/organizations/o1/documents/d1/pack/export"),
      makeMockRequest("/protected-packs/something"),
      makeMockRequest("/pack-viewer", { method: "POST" }),
      makeMockRequest("/brand/avana-logo.svg", {
        headers: { Authorization: "Bearer secret" },
      }),
      makeMockRequest("https://other-origin.example/brand/avana-logo.svg"),
    ];

    for (const req of bypassRequests) {
      const { intercepted } = await runtime.dispatchFetch(req);
      expect(intercepted).toBe(false);
    }

    // Static asset cache-miss offline must resolve cleanly to Response.error()
    const miss = await runtime.dispatchFetch(
      makeMockRequest("/brand/missing-offline.svg"),
    );
    expect(miss.intercepted).toBe(true);
    expect(miss.response?.type).toBe("error");
  });

  it("restricts Service Worker registration to /pack-viewer and /protected-pack/activate with explicit scope", async () => {
    expect(isPackViewerSwEligiblePath("/")).toBe(false);
    expect(isPackViewerSwEligiblePath("/sign-in")).toBe(false);
    expect(isPackViewerSwEligiblePath("/courses/123")).toBe(false);
    expect(isPackViewerSwEligiblePath("/pack-viewer")).toBe(true);
    expect(isPackViewerSwEligiblePath("/pack-viewer/")).toBe(true);
    expect(isPackViewerSwEligiblePath("/protected-pack/activate")).toBe(true);
    expect(isPackViewerSwEligiblePath("/protected-pack/activate/")).toBe(true);

    const registerMock = vi.fn().mockResolvedValue({});
    const getRegistrationMock = vi.fn().mockResolvedValue(undefined);
    const updateMock = vi.fn().mockResolvedValue(undefined);

    vi.stubGlobal("navigator", {
      serviceWorker: {
        register: registerMock,
        getRegistration: getRegistrationMock,
      },
    });

    // Landing route: must NOT register or download SW
    vi.stubGlobal("window", {
      location: { pathname: "/" },
    });
    await registerPackViewerServiceWorker();
    expect(registerMock).not.toHaveBeenCalled();

    // Eligible route without existing registration: registers with explicit scope
    vi.stubGlobal("window", {
      location: { pathname: "/pack-viewer" },
    });
    if (import.meta.env.PROD) {
      await registerPackViewerServiceWorker();
      expect(registerMock).toHaveBeenCalledWith("/pack-viewer-sw.js", {
        scope: "/pack-viewer",
      });

      // Existing matching registration: calls update() instead of duplicate register()
      registerMock.mockClear();
      getRegistrationMock.mockResolvedValue({
        active: { scriptURL: `${ORIGIN}/pack-viewer-sw.js` },
        update: updateMock,
      });
      await registerPackViewerServiceWorker();
      expect(registerMock).not.toHaveBeenCalled();
      expect(updateMock).toHaveBeenCalledTimes(1);
    }
  });

  it("emits single-file index.html, manifest.webmanifest, versioned pack-viewer-sw.js, and icons in dist/", () => {
    const distDir = path.join(webRoot, "dist");
    expect(fs.existsSync(path.join(distDir, "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(distDir, "404.html"))).toBe(true);
    expect(fs.existsSync(path.join(distDir, "manifest.webmanifest"))).toBe(true);
    expect(fs.existsSync(path.join(distDir, "pack-viewer-sw.js"))).toBe(true);
    expect(fs.existsSync(path.join(distDir, "favicon.png"))).toBe(true);
    expect(fs.existsSync(path.join(distDir, "apple-touch-icon.png"))).toBe(true);
    expect(fs.existsSync(path.join(distDir, "brand/avana-logo.svg"))).toBe(true);

    const distHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf-8");
    expect(distHtml).not.toContain("fonts.googleapis.com");
    expect(distHtml).toContain('rel="manifest" href="/manifest.webmanifest"');

    const distSw = fs.readFileSync(path.join(distDir, "pack-viewer-sw.js"), "utf-8");
    expect(distSw).not.toContain("__AVANA_BUILD_HASH__");
    expect(distSw).toMatch(/const CACHE_VERSION = "[0-9a-f]{12}";/);
    expect(distSw).not.toContain('"/index.html"');
  });
});

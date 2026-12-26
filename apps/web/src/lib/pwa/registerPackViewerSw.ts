const PACK_VIEWER_SW_URL = "/pack-viewer-sw.js";
const PACK_VIEWER_SW_SCOPE = "/pack-viewer";

export function isPackViewerSwEligiblePath(pathname: string): boolean {
  return (
    pathname === "/pack-viewer" ||
    pathname.startsWith("/pack-viewer/") ||
    pathname === "/protected-pack/activate" ||
    pathname.startsWith("/protected-pack/activate/")
  );
}

/**
 * Registers the AVANA Pack Viewer Service Worker safely in production builds.
 * - Only registers/updates on `/pack-viewer` and `/protected-pack/activate`.
 * - Explicitly scopes the SW to `/pack-viewer` so other routes are never controlled.
 * - Reuses an existing matching registration to avoid duplicate registrations.
 * - Never throws or blocks application boot if registration fails or is unsupported.
 */
export async function registerPackViewerServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD) return;
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  if (!isPackViewerSwEligiblePath(window.location.pathname)) return;

  try {
    const swContainer = navigator.serviceWorker;
    if (typeof swContainer.getRegistration === "function") {
      const existing = await swContainer.getRegistration(PACK_VIEWER_SW_SCOPE);
      if (existing) {
        const scriptUrl =
          existing.active?.scriptURL ||
          existing.installing?.scriptURL ||
          existing.waiting?.scriptURL ||
          "";
        if (
          scriptUrl.endsWith(PACK_VIEWER_SW_URL) &&
          typeof existing.update === "function"
        ) {
          await existing.update();
          return;
        }
      }
    }

    await swContainer.register(PACK_VIEWER_SW_URL, {
      scope: PACK_VIEWER_SW_SCOPE,
    });
  } catch {
    // Best-effort registration; offline shell degrades gracefully if blocked
  }
}

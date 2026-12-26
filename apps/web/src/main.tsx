import "@fontsource-variable/vazirmatn";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import "./index.css";
import { router } from "./routes/index.js";
import { QueryProvider } from "./providers/QueryProvider.js";
import { AuthProvider } from "./providers/AuthProvider.js";
import { initGtm, isAnalyticsEnabled } from "./lib/tracker/index.js";
import { AppErrorBoundary } from "./components/error/index.js";
import { registerPackViewerServiceWorker } from "./lib/pwa/registerPackViewerSw.js";

// Initialize GTM container at client boot ONLY if configured and user consent is active
if (isAnalyticsEnabled()) {
  initGtm();
}

void registerPackViewerServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryProvider>
      <AuthProvider>
        <AppErrorBoundary>
          <RouterProvider router={router} />
        </AppErrorBoundary>
      </AuthProvider>
    </QueryProvider>
  </StrictMode>,
);

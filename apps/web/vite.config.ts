import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Plugin to duplicate index.html to 404.html and create .nojekyll in production dist
 * to guarantee SPA routing works on direct refresh in GitHub Pages without Jekyll processing.
 */
function githubPagesSpaPlugin(): Plugin {
  return {
    name: "github-pages-spa-plugin",
    closeBundle() {
      const distDir = path.resolve(__dirname, "dist");
      const indexPath = path.join(distDir, "index.html");
      const notFoundPath = path.join(distDir, "404.html");
      const noJekyllPath = path.join(distDir, ".nojekyll");

      try {
        if (fs.existsSync(indexPath)) {
          fs.copyFileSync(indexPath, notFoundPath);
          fs.writeFileSync(noJekyllPath, "");
        }
      } catch {
        // Best-effort: ignore file copy errors during dev/test runs
      }
    },
  };
}

/**
 * Plugin to inject a deterministic build hash (derived from dist/index.html)
 * into dist/pack-viewer-sw.js so every production build gets a unique cache version.
 */
function packViewerSwVersionPlugin(): Plugin {
  return {
    name: "pack-viewer-sw-version-plugin",
    closeBundle() {
      const distDir = path.resolve(__dirname, "dist");
      const indexPath = path.join(distDir, "index.html");
      const swPath = path.join(distDir, "pack-viewer-sw.js");

      try {
        if (!fs.existsSync(indexPath) || !fs.existsSync(swPath)) return;
        const hash = crypto
          .createHash("sha256")
          .update(fs.readFileSync(indexPath))
          .digest("hex")
          .slice(0, 12);
        const swContent = fs.readFileSync(swPath, "utf-8");
        if (swContent.includes("__AVANA_BUILD_HASH__")) {
          fs.writeFileSync(
            swPath,
            swContent.replace(/__AVANA_BUILD_HASH__/g, hash),
            "utf-8",
          );
        }
      } catch {
        // Best-effort: avoid breaking build if SW file is unavailable
      }
    },
  };
}

/**
 * Plugin to attach X-Robots-Tag: noindex, nofollow header on /admin/* HTML responses
 * in Vite dev and preview servers.
 */
function adminRobotsHeaderPlugin(): Plugin {
  const attachHeader = (
    req: { originalUrl?: string; url?: string },
    res: { setHeader: (name: string, value: string) => void },
    next: () => void,
  ) => {
    const rawUrl = req.originalUrl || req.url || "";
    const cleanPath = rawUrl.split(/[?#]/)[0];
    if (cleanPath === "/admin" || cleanPath.startsWith("/admin/")) {
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
    }
    next();
  };

  return {
    name: "admin-robots-header-plugin",
    configureServer(server) {
      server.middlewares.use(attachHeader);
    },
    configurePreviewServer(server) {
      server.middlewares.use(attachHeader);
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isBuild = command === "build";
  const isDev = !isBuild && mode !== "production";

  const rawBase =
    process.env.BASE_PATH ||
    process.env.VITE_BASE_PATH ||
    process.env.BASE_URL ||
    "/";

  const base =
    rawBase === "./"
      ? "./"
      : rawBase.startsWith("/")
        ? rawBase.endsWith("/")
          ? rawBase
          : `${rawBase}/`
        : `/${rawBase}/`;

  return {
    base,
    // viteSingleFile is only used in production build mode.
    // In dev it conflicts with the proxy and HMR.
    plugins: isDev
      ? [react(), tailwindcss(), adminRobotsHeaderPlugin()]
      : [
          react(),
          tailwindcss(),
          viteSingleFile({ overrideConfig: { base } }),
          githubPagesSpaPlugin(),
          packViewerSwVersionPlugin(),
          adminRobotsHeaderPlugin(),
        ],
    resolve: {
      alias: [
        { find: "@", replacement: path.resolve(__dirname, "src") },
        {
          find: "@avana/pack-renderer/styles.css",
          replacement: path.resolve(
            __dirname,
            "../../packages/pack-renderer/src/styles/pack-renderer.css",
          ),
        },
        {
          find: "@avana/pack-renderer",
          replacement: path.resolve(
            __dirname,
            "../../packages/pack-renderer/src/index.ts",
          ),
        },
      ],
    },
    server: {
      // Bind to 127.0.0.1 only — prevents IPv4/IPv6 address ambiguity where
      // macOS can route 'localhost' to different sockets across sessions.
      host: "127.0.0.1",
      port: 5173,
      // Fail immediately if port is taken by a stale process instead of
      // silently picking 5174, 5175, etc. which confuse the browser.
      strictPort: true,
      proxy: {
        "/v1": {
          target: "http://127.0.0.1:3000",
          changeOrigin: true,
          // Preserve host so cookies/CORS work correctly
          headers: {
            "X-Forwarded-Host": "localhost:5173",
          },
        },
      },
    },
  };
});

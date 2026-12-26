import path from "path";
import { fileURLToPath } from "url";
import { defineProject } from "vitest/config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineProject({
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(__dirname, "src") },
      { find: "@avana/ui", replacement: path.resolve(__dirname, "../../packages/ui/src/index.ts") },
      { find: "@avana/contracts", replacement: path.resolve(__dirname, "../../packages/contracts/src/index.ts") },
      { find: "@avana/domain", replacement: path.resolve(__dirname, "../../packages/domain/src/index.ts") },
      {
        find: "@avana/pack-renderer/styles.css",
        replacement: path.resolve(__dirname, "../../packages/pack-renderer/src/styles/pack-renderer.css"),
      },
      {
        find: "@avana/pack-renderer",
        replacement: path.resolve(__dirname, "../../packages/pack-renderer/src/index.ts"),
      },
    ],
  },
  test: {
    name: "web",
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});

import path from "path";
import { fileURLToPath } from "url";
import { defineProject } from "vitest/config";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineProject({
  resolve: {
    alias: {
      "@avana/domain": path.resolve(__dirname, "../domain/src/index.ts"),
    },
  },
  test: {
    name: "pack-renderer",
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});

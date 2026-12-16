import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Unit tests: `npm test` (runs once) or `npm run test:watch`. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});

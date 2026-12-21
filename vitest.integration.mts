import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests that need the LOCAL Supabase database (`supabase start`). Run with `pnpm test:integration`.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
  },
});

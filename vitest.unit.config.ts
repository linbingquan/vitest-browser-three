import { defineConfig } from "vitest/config";

// Pure Node tests that do not need a browser or GPU backend. Browser-mode
// tests stay in `test/*.test.ts` and use `vite.config.ts`.
export default defineConfig({
  test: {
    include: ["test/unit/**/*.test.ts"],
    environment: "node",
  },
});

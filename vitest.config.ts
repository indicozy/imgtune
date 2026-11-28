import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // The end-to-end run starts a real Next app and Chromium; it has its own config (vitest.e2e.config.ts).
    exclude: [...configDefaults.exclude, "test/e2e.test.ts", "test/remote.e2e.test.ts", "test/media.e2e.test.ts", "test/index.e2e.test.ts"],
    maxWorkers: 4,
  },
});

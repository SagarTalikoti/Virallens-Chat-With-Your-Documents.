import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    hookTimeout: 30_000,
    testTimeout: 30_000,
    poolOptions: {
      forks: {
        maxForks: 3,
      },
      threads: {
        maxThreads: 3,
      },
    },
  },
});

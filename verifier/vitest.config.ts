import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["verifier/*.test.mts"],
    globalSetup: ["verifier/global-setup.mts"],
    globalTeardown: ["verifier/global-teardown.mts"],
    testTimeout: 120000,
    hookTimeout: 180000,
    teardownTimeout: 30000,
    fileParallelism: false,
    sequence: { concurrent: false },
    environment: "node",
  },
});
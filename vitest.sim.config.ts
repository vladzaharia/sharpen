import { defineConfig } from "vitest/config";

// The lineup simulation: plain Node pool, no Workers runtime. Not part of `npm test` or `check`.
export default defineConfig({
  test: {
    include: ["test/sim/**/*.sim.ts"],
    environment: "node",
    pool: "forks",
    testTimeout: 3_600_000,
    hookTimeout: 60_000,
  },
});

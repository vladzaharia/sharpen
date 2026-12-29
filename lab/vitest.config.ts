import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The files end in .lab.ts so that the app's own run, which starts the app's Worker, leaves them alone.
export default defineConfig({
  root: import.meta.dirname,
  define: {
    LAB_VERSION: JSON.stringify("the-version-online"),
    LAB_TEACH: JSON.stringify({
      program: "program-1",
      forms: { numbers: 1, puck: 1 },
    }),
  },
  plugins: [
    cloudflareTest({
      config: "./cloudflare.config.ts",
      miniflare: {
        bindings: {
          LAB_KEY: "test-only-lab-key-of-at-least-32-characters",
          HONE_PACKAGE: "a".repeat(64),
          // Of "m" 43 times.
          LAB_MINI_KEY_HASH:
            "6950df1962704ead20733418df924c40db679667c3d2ab56385a13d6d4f055a5",
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.lab.ts"],
    fsModuleCache: false,
    // The simulated seasons keep a processor busy for half a minute, and on a small machine the files beside them starve.
    // The longest file takes as long as all others together, so a third one at once saves nothing.
    maxWorkers: 2,
    // Nothing here waits for a clock: a test takes as long as its steps, and the first of a file starts the Worker too.
    // The limit only ends one that hangs.
    testTimeout: 60_000,
  },
});

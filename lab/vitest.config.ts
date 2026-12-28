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
          // Of "t" 43 times.
          LAB_TAUGHT_KEY_HASH:
            "80383f974f22964fd6b7ae851b6ccc9180ed4e6fcb2e415bafcab6d822139238",
        },
      },
    }),
  ],
  test: { include: ["test/**/*.lab.ts"], fsModuleCache: false },
});

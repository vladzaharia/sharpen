import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The files end in .lab.ts so that the app's own run, which starts the app's Worker, leaves them alone.
export default defineConfig({
  root: import.meta.dirname,
  define: { LAB_VERSION: JSON.stringify("the-version-online") },
  plugins: [
    cloudflareTest({
      config: "./cloudflare.config.ts",
      miniflare: {
        bindings: { LAB_KEY: "test-only-lab-key-of-at-least-32-characters" },
      },
    }),
  ],
  test: { include: ["test/**/*.lab.ts"], fsModuleCache: false },
});

import { bindings, defineConfig, exports } from "cf/config";

// A Worker apart from the app: its own index, its own bucket. The app has no binding to either.
export default defineConfig({
  worker: {
    name: "sharpen-hone-lab",
    domains: ["hone-lab.sharpen.here"],
    workersDev: false,
    previewUrls: false,
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-07",
    // Reading a whole game back to check its hash takes more than the default 30 seconds of CPU.
    limits: { cpuMs: 300_000 },
    exports: { HoneLab: exports.durableObject({ storage: "sqlite" }) },
    env: {
      HONE_LAB: bindings.durableObject({
        worker: "sharpen-hone-lab",
        exportName: "HoneLab",
      }),
      FILMS: bindings.r2({ name: "sharpen-hone-training" }),
      // The one credential, made by `python3 -m lab.films key`. Without it every request is refused.
      LAB_KEY: bindings.secret(),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: false },
    },
  },
});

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
    exports: {
      HoneLab: exports.durableObject({ storage: "sqlite" }),
      LabRunner: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      HONE_LAB: bindings.durableObject({
        worker: "sharpen-hone-lab",
        exportName: "HoneLab",
      }),
      FILMS: bindings.r2({ name: "sharpen-hone-training" }),
      // The one credential, replaced by every run of lab.films. Without it every request is refused.
      LAB_KEY: bindings.secret(),
      LAB_RUNNERS: bindings.durableObject({
        worker: "sharpen-hone-lab",
        exportName: "LabRunner",
      }),
      HONE_WEIGHTS: bindings.r2({ name: "sharpen-hone-weights" }),
      // The film program of the release this goes out with. It hands work to no other.
      HONE_PACKAGE: bindings.text<string>(process.env.HONE_PACKAGE || ""),
      // The SHA-256 of the key of the machine at home. Without it that machine's doors are shut.
      LAB_MINI_KEY_HASH: bindings.secret(),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: false },
    },
  },
});

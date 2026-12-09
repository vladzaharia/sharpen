import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "sharpen",
    domains: ["sharpen.vlad.gg"],
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-07",
    assets: { htmlHandling: "none", runWorkerFirst: ["/", "/index.html"] },
    exports: {
      Workshop: exports.durableObject({ storage: "sqlite" }),
      EquipmentPool: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ASSETS: bindings.assets(),
      WORKSHOPS: bindings.durableObject({
        worker: "sharpen",
        exportName: "Workshop",
      }),
      EQUIPMENT_POOLS: bindings.durableObject({
        worker: "sharpen",
        exportName: "EquipmentPool",
      }),
      DISCORD_APPLICATION_ID: bindings.secret(),
      DISCORD_PUBLIC_KEY: bindings.secret(),
      DISCORD_BOT_TOKEN: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      DISCORD_GUILD_ID: bindings.text<string>(""),
      ORGANIZER_ROLE_ID: bindings.text<string>(""),
      TIMEZONE: bindings.text<string>("America/Los_Angeles"),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: true },
    },
  },
});

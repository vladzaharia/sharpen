import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { idleWorkers, offlineWorkers } from "./scripts/offline-worker.mjs";
import { sheets } from "./scripts/sheets.ts";
import { uiStyles, writeAppStyles } from "./scripts/ui-styles.ts";

export default defineConfig(({ command }) => ({
  // The Cloudflare plugin also reads .env and copies credentials into process.env.
  envDir: command === "build" ? false : undefined,
  // The sign-in checks start a second dev server. Rebuilding its optimized
  // dependencies must not replace the running preview's Worker modules.
  ...(command === "serve" &&
    process.env.SHARPEN_IDENTITY_PREVIEW === "1" && {
      cacheDir: "node_modules/.vite-identity",
    }),
  plugins: [
    // Before the Worker's own middleware, which would answer the worker files.
    idleWorkers(),
    // Workers AI has no local form: no remote session, sign-in or cost in development and checks.
    cloudflare({ remoteBindings: false }),
    uiStyles(writeAppStyles),
    sheets(),
    offlineWorkers(),
    {
      name: "reload-worker-modules",
      apply: "serve",
      hotUpdate({ modules, timestamp }) {
        if (
          !modules.length ||
          !this.environment.config.resolve.conditions.includes("workerd")
        )
          return;
        // The Worker registers table owners at module evaluation. Reloading the
        // entire Worker keeps those owners and their registry in the same generation.
        for (const mod of modules)
          this.environment.moduleGraph.invalidateModule(
            mod,
            undefined,
            timestamp,
            true,
          );
        this.environment.hot.send({ type: "full-reload" });
        return [];
      },
    },
  ],
  build: {
    minify: true,
    rolldownOptions: {
      // Dependencies ship "use client" for React Server Components. This app
      // has no server components, so the directive is meaningless here.
      onLog(level, log, defaultHandler) {
        if (log.code === "MODULE_LEVEL_DIRECTIVE") return;
        defaultHandler(level, log);
      },
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            { name: "base-ui", test: /node_modules[\\/]@base-ui[\\/]/ },
            { name: "tanstack", test: /node_modules[\\/]@tanstack[\\/]/ },
            // Keep the offline print images cacheable across changes to copy
            // and layout. Only the lazy Promotions page imports these files.
            {
              test: /web[\\/]promotion[\\/]media[\\/]/,
              name: (id) =>
                `promotion-${id.split(/[\\/]/).pop()?.split(".")[0]}`,
            },
          ],
        },
      },
    },
  },
}));

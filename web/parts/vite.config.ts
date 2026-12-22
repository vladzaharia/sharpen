import { resolve } from "node:path";
import { defineConfig } from "vite";
import { uiStyles, writePartStyles } from "../../scripts/ui-styles.ts";

export default defineConfig({
  root: resolve(import.meta.dirname, "../.."),
  cacheDir: "node_modules/.vite-parts",
  envDir: false,
  server: { open: "/web/parts/index.html" },
  plugins: [uiStyles(writePartStyles)],
});

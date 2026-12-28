import { relative } from "node:path/posix";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { taken, teach, version } from "./version.ts";

const root = `${import.meta.dirname}/..`;

export default defineConfig({
  envDir: false,
  define: {
    LAB_VERSION: JSON.stringify(version()),
    LAB_TEACH: JSON.stringify(teach()),
  },
  plugins: [
    cloudflare(),
    {
      name: "taken",
      generateBundle() {
        for (const id of this.getModuleIds()) {
          const path = relative(root, id.replace(/\?.*/, ""));
          if (/^(src|video)\//.test(path) && !taken.includes(path))
            this.error(`${path} is missing in lab/version.ts.`);
        }
      },
    },
  ],
});

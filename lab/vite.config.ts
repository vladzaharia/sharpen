import { execFileSync } from "node:child_process";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

const version = execFileSync("git", ["rev-parse", "HEAD:lab"], {
  cwd: import.meta.dirname,
  encoding: "utf8",
}).trim();

export default defineConfig({
  envDir: false,
  define: { LAB_VERSION: JSON.stringify(version) },
  plugins: [cloudflare()],
});

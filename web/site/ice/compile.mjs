import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { bundledStyles } from "../../../scripts/ui-styles.ts";

const source = import.meta.dirname;
export const root = join(source, "../../..");
const generated = join(root, "web/generated");
const config = {
  absWorkingDir: source,
  bundle: true,
  jsx: "automatic",
  target: "es2022",
  tsconfig: join(root, "web/tsconfig.json"),
  alias: { "@sharpen/ui": join(root, "packages/ui/src/index.ts") },
  define: { "process.env.NODE_ENV": '"production"' },
};

/** Compile the JSX once at build time. Only the markup enters the Worker. */
export async function renderModule(name) {
  mkdirSync(generated, { recursive: true });
  const directory = mkdtempSync(join(generated, ".home-"));
  const outfile = join(directory, "view.mjs");
  try {
    const { metafile } = await build({
      ...config,
      entryPoints: [name],
      platform: "node",
      format: "esm",
      packages: "external",
      outfile,
      metafile: true,
    });
    const module = await import(pathToFileURL(outfile).href);
    return { ...module, components: bundledStyles(metafile) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
export async function browserModule(name) {
  const output = await build({
    ...config,
    entryPoints: [name],
    platform: "browser",
    format: "iife",
    minify: true,
    write: false,
  });
  return output.outputFiles[0].text;
}

import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { build, type Metafile } from "esbuild";
import type { Plugin } from "vite";

const root = resolve(import.meta.dirname, "..");
const source = join(root, "packages/ui/src");
const generated = join(root, "web/generated");

export const layers = [
  "tokens",
  "base",
  "components",
  "layout",
  "features",
  "parts",
  "shell",
  "screens",
  "print",
];
export const layerOrder = `@layer ${layers.join(", ")};\n`;

/** Every page has these, in this order. All other files belong to a component. */
export const foundation = ["tokens-old", "tokens", "base"];

export const readStyles = (name: string) =>
  readFileSync(join(source, `${name}.css`), "utf8");

export function componentStyles() {
  const names = readdirSync(source)
    .filter((file) => file.endsWith(".css"))
    .map((file) => file.slice(0, -4))
    .filter((name) => !foundation.includes(name))
    .sort();
  for (const name of names)
    assert(
      existsSync(join(source, `${name}.tsx`)),
      `${name}.css needs a component ${name}.tsx beside it`,
    );
  return names;
}

export const styleSheet = (names: string[]) =>
  layerOrder + names.map(readStyles).join("");

/** The style files of the components that end up in a bundle, from the sources or the package. */
export function bundledStyles({ outputs }: Pick<Metafile, "outputs">) {
  const drawn = new Set<string>();
  for (const { inputs } of Object.values(outputs))
    for (const [path, { bytesInOutput }] of Object.entries(inputs)) {
      const [, name] =
        /(?:packages\/ui\/src|@sharpen\/ui\/dist)\/([a-z-]+)\.(?:tsx|js)$/.exec(
          path,
        ) ?? [];
      if (name && bytesInOutput) drawn.add(name);
    }
  return componentStyles().filter((name) => drawn.has(name));
}

// Lazy screens are part of the trace. Their styles have to be there before them.
async function appComponents() {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ["web/main.tsx"],
    outdir: generated,
    format: "esm",
    packages: "external",
    bundle: true,
    write: false,
    metafile: true,
    // A clean checkout has no generated assets yet.
    external: ["*/generated/promotion-assets.json"],
    loader: {
      ".css": "text",
      ".svg": "text",
      ".woff2": "file",
      ".jpg": "file",
      ".mp4": "file",
      ".webp": "file",
    },
  });
  return bundledStyles(metafile);
}

function write(name: string, css: string) {
  const file = join(generated, name);
  if (existsSync(file) && readFileSync(file, "utf8") === css) return;
  mkdirSync(generated, { recursive: true });
  const temporary = `${file}.${process.pid}`;
  writeFileSync(temporary, css);
  renameSync(temporary, file);
}

/** One flat sheet: the app links it and the Worker serves its text to sign-in. */
export const writeAppStyles = async () =>
  write("ui.css", styleSheet([...foundation, ...(await appComponents())]));

/** Every component, for the page that draws them all. */
export const writePartStyles = async () =>
  write("parts.css", styleSheet([...foundation, ...componentStyles()]));

/** Writes a sheet again when a style file changes, or a screen starts to use a component. */
export function uiStyles(writeStyles: () => Promise<void>): Plugin {
  return {
    name: "ui-styles",
    apply: "serve",
    async configureServer({ watcher, config }) {
      await writeStyles();
      let timer: NodeJS.Timeout | undefined;
      watcher.on("all", (_, file) => {
        if (
          file.startsWith(generated) ||
          !(file.startsWith(source) || /\/web\/.*\.tsx?$/.test(file))
        )
          return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          writeStyles().catch((error) => config.logger.error(String(error)));
        }, 50);
      });
    },
  };
}

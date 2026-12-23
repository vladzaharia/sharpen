import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";
import lock from "../../../package-lock.json" with { type: "json" };

const pin = (name) => lock.packages[`node_modules/${name}`].version;
const json = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

function manifest(archive) {
  return json({
    name: "sharpen-ui-starter",
    private: true,
    type: "module",
    scripts: {
      dev: "vite",
      build: "tsc --noEmit && vite build",
      preview: "vite preview",
    },
    dependencies: {
      "@sharpen/ui": `file:./${archive}`,
      "lucide-react": pin("lucide-react"),
      react: pin("react"),
      "react-dom": pin("react-dom"),
      uqr: pin("uqr"),
    },
    devDependencies: {
      "@types/react": pin("@types/react"),
      "@types/react-dom": pin("@types/react-dom"),
      typescript: pin("typescript"),
      vite: pin("vite"),
    },
  });
}

const tsconfig = json({
  compilerOptions: {
    target: "ES2022",
    module: "NodeNext",
    jsx: "react-jsx",
    types: ["react", "react-dom"],
    strict: true,
    noUncheckedSideEffectImports: true,
  },
  include: ["examples/**/*.tsx"],
});

const viteConfig = String.raw`import { defineConfig } from "vite";

export default defineConfig({
  build: {
    rolldownOptions: {
      onLog(level, log, forward) {
        // These dependencies mark React client components for server builds.
        const file = log.id?.replaceAll("\\", "/") ?? "";
        if (
          level === "warn" &&
          log.code === "MODULE_LEVEL_DIRECTIVE" &&
          log.message.includes('directive "use client"') &&
          (/\/node_modules\/@base-ui\/(react|utils)\//.test(file) ||
            /\/node_modules\/lucide-react\/dist\/esm\/(Icon|context)\.mjs$/.test(file))
        ) return;
        forward(level, log);
      },
    },
  },
});
`;

const html = `<!doctype html>
<html lang="en" data-sharpen-ui data-volume="loud">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Game jobs</title>
    <style>
      #root {
        max-inline-size: 44rem;
        margin-inline: auto;
        padding: var(--pad);
      }
    </style>
  </head>
  <body>
    <main id="root"></main>
    <script type="module" src="/examples/main.tsx"></script>
  </body>
</html>
`;

export function buildStarter(ui, sources) {
  const archive = `sharpen-ui-${ui.version}.tgz`;
  const files = {
    [archive]: [readFileSync(ui.archive), { level: 0 }],
    "AGENTS.md": readFileSync(join(ui.directory, "AGENTS.md")),
    "llms.txt": readFileSync(join(ui.directory, "llms.txt")),
    "index.html": Buffer.from(html),
    "package.json": manifest(archive),
    "tsconfig.json": tsconfig,
    "vite.config.js": Buffer.from(viteConfig),
  };
  for (const [name, source] of Object.entries(sources)) {
    if (name === "package.json") continue;
    assert.match(name, /^[\w-]+\.tsx$/);
    files[`examples/${name}`] = Buffer.from(source);
  }

  // ZIP timestamps use local wall time. Keep both that time and file order
  // independent of the build machine and the Guide's reading order.
  const ordered = Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((name) => [name, files[name]]),
  );
  return {
    name: `sharpen-ui-starter-${ui.version}.zip`,
    bytes: Buffer.from(zipSync(ordered, { mtime: new Date(2000, 0, 1, 12) })),
  };
}

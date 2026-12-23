import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { themeFiles } from "../src/core/theme-files.ts";

// Each special theme is one style sheet, named by what is in it, beside the
// chunk its moves become. The server and the client both read its name here.
const sheets = {};
await mkdir("public/assets", { recursive: true });
await mkdir("web/generated", { recursive: true });
for (const { name: id } of (
  await readdir("web/themes", { withFileTypes: true })
)
  .filter((entry) => entry.isDirectory())
  .sort((a, b) => a.name.localeCompare(b.name))) {
  const result = await build({
    entryPoints: [`web/themes/${id}/theme.css`],
    bundle: true,
    minify: true,
    write: false,
  });
  const css = result.outputFiles[0].contents;
  const hash = createHash("sha256").update(css).digest("hex").slice(0, 8);
  sheets[id] = `/assets/theme-${id}-${hash}.css`;
  if (!existsSync(`public${sheets[id]}`))
    await writeFile(`public${sheets[id]}`, css);
}
for (const name of await readdir("public/assets"))
  if (
    /^theme-[\w-]+-[\da-f]{8}\.css$/.test(name) &&
    !Object.values(sheets).includes(`/assets/${name}`)
  )
    await rm(`public/assets/${name}`);
const drawn = Object.keys(sheets).sort().join(", ");
const named = [...themeFiles].sort().join(", ");
if (drawn !== named)
  throw new Error(
    `web/themes/ holds ${drawn}, and src/core/theme-files.ts names ${named}.`,
  );
const file = "web/generated/themes.json";
const data = JSON.stringify(sheets);
if ((await readFile(file, "utf8").catch(() => null)) !== data)
  await writeFile(file, data);

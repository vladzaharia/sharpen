// Lays the built Discord messages beside the drawn ones, phone, dark and light, on one page outside the repository.
// npm run discord:preview -- --design <path to the design's final folder> [--out <file.html>]
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values } = parseArgs({
  options: { design: { type: "string" }, out: { type: "string" } },
});
if (!values.design) throw new Error("Pass --design <path to final>");
const design = resolve(values.design);
const out = resolve(
  values.out ?? join(tmpdir(), "sharpen-discord-preview", "index.html"),
);
if (!relative(root, out).startsWith(".."))
  throw new Error("The preview is written outside the repository");
mkdirSync(join(out, ".."), { recursive: true });

const built = join(out, "..", "scenes.json");
const run = (command, args) =>
  execFileSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, SCENES_OUT: built },
  });
run(process.execPath, ["scripts/build-client.mjs"]);
run("npx", [
  "vitest",
  "run",
  "test/discord-scenes.test.ts",
  "--reporter=default",
  "--reporter=./scripts/scene-reporter.mjs",
]);
const scenes = JSON.parse(readFileSync(built, "utf8"));

const file = (path) => pathToFileURL(path).href;
const source = (path) => `<script src="${file(join(design, path))}"></script>`;
// The built side shows the repository's artwork, under the plain name and under an uploaded one.
const art = Object.fromEntries(
  readdirSync(join(root, "assets/emojis"))
    .sort((a, b) => a.endsWith(".svg") - b.endsWith(".svg"))
    .map((name) => [
      name.replace(/\.\w+$/, ""),
      file(join(root, "assets/emojis", name)),
    ]),
);
const pages = [...new Set(scenes.map((scene) => scene.page))].sort();
const scripts = pages.flatMap((page) =>
  ["film.js", "emoji.js", "sheet.js", "scenes.js"]
    .filter((name) => readdirSync(join(design, page)).includes(name))
    .map((name) => source(`${page}/${name}`)),
);
const json = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");

// Runs in the preview page: collects what the design's pages draw, then draws both sides.
function compare(scenes, art) {
  const found = window.drawn;
  const main = document.querySelector("main");
  const plain = (name) => art[name] ?? art[name.replace(/_[a-f\d]{6}$/, "")];
  const names = (value) =>
    [...JSON.stringify(value).matchAll(/sharpen_\w+/g)].map(([name]) => name);
  const data = {
    me: Cast.me,
    app: Cast.app,
    server: Cast.server,
    users: Cast.users,
    roles: Cast.roles,
    channels: Cast.channels,
    files: Parts.files,
  };
  const base = {
    data,
    now: Cast.START - 7 * 3600,
    timeZone: "America/Los_Angeles",
  };
  for (const { page, title, message } of scenes) {
    const shot = found[page]
      ?.flatMap((section) => section.shots)
      .find((x) => x.title === title);
    const section = main.appendChild(document.createElement("section"));
    section.appendChild(document.createElement("h2")).textContent =
      `${page}: ${title}`;
    const errors = KitCheck.message(message, { files: Parts.files }).errors;
    if (!shot) errors.push({ path: "scene", text: "is not drawn" });
    if (errors.length)
      section.appendChild(document.createElement("pre")).textContent = errors
        .map(({ path, text }) => `${path} ${text}`)
        .join("\n");
    const row = section.appendChild(document.createElement("div"));
    row.className = "row";
    const scene = shot?.scene ?? {};
    const last = scene.messages?.at(-1) ?? {};
    for (const theme of ["dark", "light"])
      for (const side of ["Built", "Drawn"]) {
        if (side === "Drawn" && !shot) continue;
        const figure = row.appendChild(document.createElement("figure"));
        figure.appendChild(document.createElement("figcaption")).textContent =
          `${side}, ${theme}`;
        const phone = figure.appendChild(document.createElement("div"));
        const shown =
          side === "Drawn"
            ? scene
            : {
                place: scene.place ?? { kind: "dm", name: "Sharpen" },
                messages: [{ time: last.time, message }],
                data: {
                  ...data,
                  emoji: Object.fromEntries(
                    names(message).map((name) => [name, plain(name)]),
                  ),
                },
              };
        Kit.draw(phone, { ...base, ...shown, theme, frame: "phone" });
      }
  }
}

writeFileSync(
  out,
  `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Built and drawn</title>
<link rel="stylesheet" href="${file(join(design, "kit/kit.css"))}">
<style>
  :root { color-scheme: dark light; }
  body { margin: 0; padding-block: 1rem; font: 1rem/1.4 system-ui, sans-serif; }
  .row { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr)); gap: 1rem; align-items: start; }
  figure { margin: 0; min-inline-size: 0; }
  h2, figcaption, pre { padding-inline: 0.5rem; }
  pre { white-space: pre-wrap; }
</style>
<main></main>
${["kit/emoji.js", "kit/check.js", "kit/kit.js", "glyphs.js", "art.js", "cast.js", "parts.js", "rows.js", "page.js"].map(source).join("\n")}
<script>window.drawn = {}; Page.draw = ({ page, sections }) => { window.drawn[page] = sections; };</script>
${scripts.join("\n")}
<script>(${compare})(${json(scenes)}, ${json(art)});</script>
`,
);
console.log(`Preview: ${out}`);

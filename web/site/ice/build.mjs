import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { transformSync } from "esbuild";
import postcss from "postcss";
import { APP_THEME, interfaceMarkPath } from "../../../src/core/app-names.ts";
import { emojiDefs } from "../emoji.mjs";
import { featuredNapkin } from "../napkin/studies.mjs";
import { icePlayback, iceStyles, ink, renderIceScene } from "./art.mjs";
import { cels } from "./cels.mjs";
import { duration, frame } from "./choreography.ts";
import { browserModule, renderModule, root } from "./compile.mjs";

const file = (path) => readFileSync(join(root, path), "utf8");
const assets = join(root, "public/assets");
const digest = (text, algorithm = "sha256", encoding = "hex") =>
  createHash(algorithm).update(text).digest(encoding);
function writeAsset(contents, extension) {
  const name = `sharpen-home-${digest(contents).slice(0, 8)}.${extension}`;
  const target = join(assets, name);
  mkdirSync(assets, { recursive: true });
  if (existsSync(target)) {
    if (readFileSync(target, "utf8") !== contents)
      throw new Error(`Asset hash collision for ${name}`);
  } else {
    const staged = join(root, "web/generated", `.${process.pid}-${name}`);
    writeFileSync(staged, contents);
    renameSync(staged, target);
  }
  return `/assets/${name}`;
}

// Retain the previous version for a running local preview. A concurrent build
// can also have published a new asset before writing its page.
function retireAssets(page) {
  const previous = join(root, "web/generated/site.html");
  if (!existsSync(previous)) return;
  const timestamp = statSync(previous).mtimeMs;
  const html = readFileSync(previous, "utf8");
  for (const name of readdirSync(assets)) {
    if (
      !/^sharpen-home-[a-f0-9]{8}\.(js|svg)$/.test(name) ||
      page.includes(name) ||
      html.includes(name)
    )
      continue;
    const path = join(assets, name);
    if (statSync(path, { throwIfNoEntry: false })?.mtimeMs < timestamp)
      rmSync(path, { force: true });
  }
}
function logo() {
  const paths = [
    ...file(join("public", interfaceMarkPath("launcher", "snow"))).matchAll(
      /<path id="(body|blade)"([^>]+)\/>/g,
    ),
  ];
  if (paths.length !== 2) throw new Error("Expected a Slot Cut body and blade");
  return paths
    .map(([, name, attrs]) => `<path class="s-${name}"${attrs}/>`)
    .join("");
}

// Compose the no-script artwork with the same articulated pieces and contact
// points as the moving play. Serve all three posters and parts in one sprite.
function poses() {
  const art = { ...cels };
  const crops = {};
  for (const [name, key, aspect] of [
    ["rink", "rink", 4.8],
    ["skate", "skate", 2.3],
    ["skate", "breakout", 5.5],
    ["zam", "zam", 2.3],
  ]) {
    const parts = [];
    crops[key] = frame(
      name,
      name === "zam" ? 2.5 : duration[name],
      aspect,
      (id, transform, alpha) => {
        if (!Object.hasOwn(cels, id))
          throw new Error(`Unknown hockey cel ${id}`);
        if (alpha)
          parts.push(
            `<use href="#${id}" transform="${transform}" opacity="${alpha}"/>`,
          );
      },
    );
    if (name !== "rink") crops[key] = "-850 0 1700 150";
    if (key in art) throw new Error(`Duplicate artwork id ${key}`);
    art[key] = parts.join("");
  }
  const sprite = writeAsset(
    `<svg xmlns="http://www.w3.org/2000/svg"><defs>${Object.entries(art)
      .map(([key, value]) => `<g id="${key}">${value}</g>`)
      .join("")}</defs></svg>`,
    "svg",
  );
  const stage = (key, cls) => {
    const rink = key === "rink";
    const wide = key === "skate" ? `<use href="${sprite}#breakout"/>` : "";
    return `<svg class="${cls}" aria-hidden="true" focusable="false" viewBox="${crops[key]}" preserveAspectRatio="xMidYMid slice"><g class="still-game"><use href="${sprite}#${key}"/>${wide}${rink ? '<rect x="1411" y="150" width="6" height="11" fill="#ffd3c8"/>' : ""}</g><g ${rink ? 'id="play"' : 'class="pack"'}></g></svg>`;
  };
  return {
    rink: stage("rink", "benchview sheetlit"),
    skate: stage("skate", "crossing"),
    zam: stage("zam", "zam"),
  };
}

const fonts = [
  "inter-latin",
  "archivo-latin",
  "sharpen-clock",
  "sharpen-clock-blade",
];
function stylesheet(napkin) {
  // The page demonstrates the clock, capacity and lineup. Leave out
  // the game and session headers, which only appear in the apps.
  const hockey = postcss.parse(file("packages/ui/src/hockey.css"));
  hockey.walkRules((rule) => {
    if (
      !/\.(?:nr-seg|nr-capacity|tactical-rink|rink-|line-diagram)/.test(
        rule.selector,
      ) ||
      rule.selector.includes(".sport-")
    )
      rule.remove();
  });
  const blocks = [
    file("packages/ui/src/styles.css"),
    hockey.toString(),
    iceStyles,
    ink(napkin.styles),
    file("web/site/ice/home.css"),
    file("web/site/ice/stories.css"),
    file("web/site/ice/plays.css"),
  ];
  return transformSync(blocks.join("\n"), {
    loader: "css",
    minify: true,
    target: "es2022",
  }).code;
}

export async function buildHome(stage, emoji, metadata) {
  const [{ content }, setup, client] = await Promise.all([
    renderModule("page.tsx"),
    browserModule("init.ts"),
    browserModule("client.tsx"),
  ]);
  const src = writeAsset(client, "js");
  const integrity = `sha384-${digest(client, "sha384", "base64")}`;
  const asset = {
    integrity,
    tag: `<script defer src="${src}" integrity="${integrity}"></script>`,
  };
  const napkin = featuredNapkin("Lu");
  const still = poses();
  const pieces = {
    ...still,
    puck: ink(stage("puck")),
    napkin: ink(napkin.drawing),
  };
  const article = content
    .replace("{{mark}}", logo)
    .replace(
      /\{\{art:(\w+)\}\}/g,
      (_, name) => pieces[name] ?? renderIceScene(name),
    );
  const icons = new Set(
    [...article.matchAll(/href="#e-(\w+)"/g)].map((match) => match[1]),
  );
  icons.add("pos_g"); // The goalie can replace a skater's position list.
  const symbols = emojiDefs(icons, emoji) + ink(stage("lock"));
  const page = `<!doctype html><html lang="en" data-sharpen-ui>
 <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
 ${metadata.replace("{{theme}}", APP_THEME)}
 ${fonts.map((name) => `<link rel="preload" href="/fonts/${name}.woff2" as="font" type="font/woff2" crossorigin>`).join("")}
 <style>${stylesheet(napkin)}</style>
 <script>${setup}</script>
 ${asset.tag}</head><body>
 <svg class="sprite" aria-hidden="true"><defs>${symbols}</defs></svg>${napkin.definitions}
 ${article}
 <script>${icePlayback}window.sharpenIce.mount()</script></body></html>`;
  const leftover = page
    .replaceAll(/\{\{(install|account-path|account-label)\}\}/g, "")
    .match(/\{\{[^}]*\}\}/g);
  if (leftover)
    throw new Error(`Unexpanded homepage tokens: ${leftover.join(", ")}`);
  retireAssets(page);
  return { page, asset };
}

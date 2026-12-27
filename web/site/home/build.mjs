import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { transformSync } from "esbuild";
import { appGround } from "../../../src/core/app-names.ts";
import { SCENE_ART } from "../../../src/scene-art.ts";
import { emojiDefs } from "../emoji.mjs";
import { assets, digest, writeAsset } from "../ice/assets.mjs";
import { browserModule, renderModule, root } from "../ice/compile.mjs";
import { foot, more, placeRows, places } from "../links.mjs";
import { markSvg } from "../mark.mjs";
import { textSize } from "../text-size.mjs";
import * as parts from "./parts.mjs";

const folder = import.meta.dirname;
const file = (name) => readFileSync(join(folder, name), "utf8").trim();
const art = (name) =>
  name === "mark-sharpen"
    ? markSvg("var(--mark-cut, var(--accent))")
    : file(join("art", `${name}.svg`));
const inside = (svg) =>
  svg
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/><\/(path|rect|circle|line|ellipse|use)>/g, "/>");
const box = (svg) => svg.match(/viewBox="([^"]+)"/)[1];

// Retain the previous version for a running local preview. A concurrent build
// can also have published a new asset before writing its page.
function retireAssets(page) {
  const previous = join(root, "web/generated/site.html");
  if (!existsSync(previous)) return;
  const plus = join(root, "web/generated/plus.html");
  const other = existsSync(plus) ? readFileSync(plus, "utf8") : "";
  const timestamp = statSync(previous).mtimeMs;
  const html = readFileSync(previous, "utf8");
  for (const name of readdirSync(assets)) {
    if (
      !/^sharpen-home-[a-f0-9]{8}\.(js)$/.test(name) ||
      page.includes(name) ||
      html.includes(name) ||
      other.includes(name)
    )
      continue;
    const path = join(assets, name);
    if (statSync(path, { throwIfNoEntry: false })?.mtimeMs < timestamp)
      rmSync(path, { force: true });
  }
}

/** The plan of the rink, lying and standing. The narrow page shows the second. */
function floor({ id, label }) {
  const map = (tall) =>
    `<svg class="floor-art floor-art--${tall ? "tall" : "wide"}" viewBox="0 0 ${tall ? "604 908" : "908 604"}" aria-hidden="true" focusable="false"><g${tall ? ' transform="translate(604 0) rotate(90)"' : ""}><use href="#plan-art"/>${tall ? "" : art("plan-labels")}</g><g transform="translate(${tall ? "556 51" : "48 49"})">${tall ? art("plan-north").replace("rotate(-90)", "rotate(0)") : art("plan-north")}</g><g class="floor-route"${tall ? ' transform="translate(604 0) rotate(90)"' : ""}>${art("plan-route").replaceAll("route-mask", tall ? "route-tall" : "route-wide")}</g></svg>`;
  const pins = JSON.parse(readFileSync(join(folder, "art/plan-pins.json")));
  const pin = (p) => {
    const [x, y, w, h] = p.at;
    const face = p.icon
      ? parts.icon(p.icon)
      : p.glyph
        ? parts.glyph(p.glyph)
        : p.name
          ? `<b>${p.number}</b><span>${p.name}</span>`
          : p.number;
    return `<button type="button" class="floor-pin" data-kind="${p.kind}" data-place="${p.place}" aria-pressed="${p.place === "l3"}" aria-label="${p.label}" style="--x:${x}%;--y:${y}%${w ? `;--w:${w}%;--h:${h}%` : ""}">${face}</button>`;
  };
  return `<s-floor id="${id}" role="group" aria-label="${label}"><div class="floor-window"><div class="floor-map">${map(false)}${map(true)}${pins.map(pin).join("")}<div class="floor-chip" role="status"><b>Locker room 3</b><span>Rink 2 side</span></div></div></div></s-floor>`;
}

const attributes = (text) =>
  Object.fromEntries(
    [...text.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [
      key,
      value.replaceAll("&amp;", "&"),
    ]),
  );

/** What the home page shows only after a press. */
const HOME_STATES = {
  icons: [
    "beer",
    "check",
    "circle-alert",
    "glass-water",
    "hash",
    "hockey-stick",
    "ice-skate",
    "map-pin",
    "minus",
    "pause",
    "play",
    "plus",
    "rotate-ccw",
    "shirt",
    "users",
    "wifi-off",
    "x",
  ],
  glyphs: ["goalie-mask", "puck"],
  emojis: [
    "answer_in",
    "answer_maybe",
    "answer_none",
    "answer_out",
    "calendar",
    "jersey_dark",
    "lineup_published",
    "people",
    "pos_d",
    "pos_g",
    "pos_c",
    "rink",
    "roster_spare",
  ],
  sweaters: [],
};

/** Every art tag of a page becomes its drawing. */
export function expand(html, sprite, emojis, states = HOME_STATES) {
  const defs = new Map();
  const need = (id, draw) => {
    if (!defs.has(id)) defs.set(id, draw());
  };
  const icon = (name) => need(`i-${name}`, () => sprite.icon(name));
  const cloth = (a) => {
    const kit = `${a.team}-${a.kit}`;
    need(
      parts.sweaterId(a.team, a.kit, a.n, a.name),
      () =>
        `<g id="${parts.sweaterId(a.team, a.kit, a.n, a.name)}">${sprite.sweater(kit, a.n, a.name)}</g>`,
    );
  };
  const drawn = (kind, name) =>
    need(
      `${kind}-${name}`,
      () =>
        `<g id="${kind}-${name}">${inside(art(kind === "crest" || kind === "glyph" ? name : `${kind}-${name}`))}</g>`,
    );
  const tags = {
    icon(a) {
      icon(a.name);
      return parts.icon(a.name);
    },
    glyph(a) {
      drawn("glyph", a.name);
      return parts.glyph(a.name);
    },
    crest(a) {
      drawn("crest", a.team);
      return parts.crest(a.team);
    },
    mark(a) {
      // A drawing that moves stands in the page: a copy of one cannot be styled.
      if ("opening" in a) return art(`mark-${a.name}`);
      drawn("mark", a.name);
      return `<svg class="mark" viewBox="${box(art(`mark-${a.name}`))}" aria-hidden="true" focusable="false"><use href="#mark-${a.name}"/></svg>`;
    },
    emoji: (a) => parts.emoji(a.name),
    sweater(a) {
      if (a.class === "is-outline")
        return `<s-sweater class="is-outline" aria-hidden="true"><svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">${sprite.sweater(`${a.team}-${a.kit}`, a.n, a.name, true)}</svg></s-sweater>`;
      cloth(a);
      return parts.sweater(a.team, a.kit, a.n, {
        name: a.name,
        label: a.label,
        className: a.class,
      });
    },
    plate: (a) => parts.plate(a.n, a["aria-label"]),
    clock: (a) => parts.clock(a.value, a.suffix, a.id),
    places: () => places(),
    placerows: () => placeRows(),
    more() {
      icon("menu");
      return more;
    },
    foot() {
      icon("arrow-up");
      return foot;
    },
    downloads: (a) => sprite.downloads(a.app),
    // Its parts move, so the drawing stands in the page itself.
    blade: (a) =>
      `<s-blade role="img" aria-label="${a["aria-label"]}">${art("sharpening")}</s-blade>`,
    // The machine of the page for maintenance, on its way over this ice.
    zam: () =>
      `<svg viewBox="-154 -188 280 190" focusable="false">${SCENE_ART.down.match(/<g data-p="sled"[\s\S]*(?=<\/g>\s*<g data-p="nut")/)[0]}</svg>`,
    ice(a) {
      drawn("ice", a.view);
      return `<s-ice tone="${a.tone}" style="${a.style}"><svg class="s-ice__art" viewBox="${box(art(`ice-${a.view}`))}" aria-hidden="true" focusable="false"><use href="#ice-${a.view}"/></svg></s-ice>`;
    },
    floor(a) {
      need("plan-art", () => `<g id="plan-art">${art("plan")}</g>`);
      for (const name of [
        "concierge-bell",
        "elevator",
        "monitor",
        "stairs-arrow-up-right",
      ])
        icon(name);
      drawn("glyph", "restroom");
      return floor(a);
    },
  };
  let body = html.replace(/<s-([a-z]+)([^>]*)\/>/g, (whole, kind, rest) => {
    if (!tags[kind]) throw new Error(`Unknown drawing: ${whole}`);
    return tags[kind](attributes(rest));
  });
  if (/<s-[a-z]+[^>]*\/>/.test(body)) throw new Error("Unexpanded drawing");
  body = body.replace(/>\s*\n\s*</g, "><");
  for (const name of states.icons) icon(name);
  for (const name of states.glyphs) drawn("glyph", name);
  for (const worn of states.sweaters) cloth(worn);
  // Only an old Internet Explorer stopped at a drawing with the Tab key.
  const light = (markup) => markup.replaceAll(' focusable="false"', "");
  return {
    body: light(body),
    symbols: light(
      `${emojiDefs(states.emojis, emojis)}${sprite.cloths()}${[...defs.values()].join("")}`,
    ),
  };
}

/** The picture of a pasted link, as a page of its own. */
export async function sharePage(emojis) {
  const sprite = await renderModule("../home/sprite.tsx");
  const { body, symbols } = expand(file("share.html"), sprite, emojis);
  return `<!doctype html><meta charset="utf-8"><style>${file("home.css")}${file("share.css")}</style><svg class="sprite" aria-hidden="true"><defs>${symbols}</defs></svg>${body}`;
}

const fonts = ["archivo-latin", "sharpen-clock-blade", "inter-latin"];

/** A page's own script, as a file named after its contents. */
export async function scriptOf(name) {
  const script = await browserModule(name);
  const address = writeAsset(script, "js");
  const integrity = `sha384-${digest(script, "sha384", "base64")}`;
  return {
    bytes: Buffer.byteLength(script),
    integrity,
    tag: `<script defer src="${address}" integrity="${integrity}"></script>`,
  };
}

export async function buildHome(emojis, metadata) {
  const sprite = await renderModule("../home/sprite.tsx");
  const { body, symbols } = expand(file("page.html"), sprite, emojis);
  const asset = await scriptOf("../home/client.mjs");
  const { code: css } = transformSync(
    `${file("home.css")}${file("../../brand/css/downloads.css")}`,
    {
      loader: "css",
      minify: true,
      target: "es2022",
    },
  );
  const page = `<!doctype html><html lang="en" data-app="home" data-noscript>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${metadata.replace("{{theme}}", appGround("launcher"))}
${fonts.map((name) => `<link rel="preload" href="/fonts/${name}.woff2" as="font" type="font/woff2" crossorigin>`).join("")}
<style>${css.trim()}</style>
<script>${textSize}{const d=document.documentElement;d.removeAttribute("data-noscript");if(!location.hash&&!matchMedia("(prefers-reduced-motion: reduce)").matches){d.dataset.opening="";setTimeout(()=>delete d.dataset.opening,4000)}}</script>
${asset.tag}</head>${body.replace(/^<body[^>]*>/, (tag) => `${tag}<svg class="sprite" aria-hidden="true"><defs>${symbols}</defs></svg>`)}</html>`;
  const leftover = page
    .replaceAll(
      /\{\{(install|account-path|account-label|(day|date)[+-]\d)\}\}/g,
      "",
    )
    .match(/\{\{[^}]*\}\}/g);
  if (leftover)
    throw new Error(`Unexpanded homepage tokens: ${leftover.join(", ")}`);
  retireAssets(page);
  return { page, asset };
}

// The page for teams invited to Hone+. It wears the home page's own styles,
// cut down to what it uses, and adds only what is new here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transformSync } from "esbuild";
import postcss from "postcss";
import { publicUrl } from "../../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../../src/origin.ts";
import { expand, scriptOf } from "../home/build.mjs";
import { renderModule, root } from "../ice/compile.mjs";
import { textSize } from "../text-size.mjs";

const file = (name) =>
  readFileSync(join(import.meta.dirname, name), "utf8").trim();
const STATES = {
  icons: [],
  glyphs: [],
  emojis: [],
  sweaters: [
    ...["8", "19", "4", "9", "12", "30", "7", "22"].map((n) => [
      "ice-owls",
      "dark",
      n,
    ]),
    ...["7", "22", "15", "3", "11", "30"].map((n) => [
      "northshore",
      "light",
      n,
    ]),
  ].map(([team, kit, n]) => ({ team, kit, n })),
};
const MARK = `<svg viewBox="0 0 131 80" aria-hidden="true" focusable="false"><g transform="matrix(1 0 -.225 1 18 0)"><path d="M0 6 6 0H21V74L15 80H0Z"/><path d="M16 30H49V50H16Z"/><path transform="translate(43)" d="M0 6 6 0H21V74L15 80H0Z"/></g><path d="M99 21 104 16H115V32H131V43L126 48H115V59L110 64H99V48H83V37L88 32H99Z"/></svg>`;

/** Rules of the home page that can meet something in this one. */
function worthKeeping(css, html) {
  const names = new Set();
  for (const [, tag] of html.matchAll(/<([a-z][\w-]*)/g)) names.add(tag);
  for (const [, list] of html.matchAll(/\sclass="([^"]*)"/g))
    for (const name of list.split(/\s+/)) names.add(`.${name}`);
  for (const [, id] of html.matchAll(/\sid="([^"]*)"/g)) names.add(`#${id}`);
  for (const [, name] of html.matchAll(/\s(data-[\w-]+|hidden)\b/g))
    names.add(`[${name}`);
  for (const [whole] of html.matchAll(/data-paint="[^"]*"/g))
    names.add(`[${whole}]`);
  for (const name of ["html", "body", "[data-pointer"]) names.add(name);
  const sheet = postcss.parse(css);
  const meets = (selector) => {
    let plain = selector;
    for (let last = ""; last !== plain; ) {
      last = plain;
      plain = plain.replace(/:[\w-]+\([^()]*\)/g, "");
    }
    const parts =
      plain
        .replace(/::?[\w-]+/g, "")
        .match(/\[data-paint="[^"]*"\]|\[[\w-]+|[.#]?[a-zA-Z][\w-]*/g) ?? [];
    return parts.every(
      (part) =>
        names.has(part) || (part.startsWith("[") && !part.startsWith("[data-")),
    );
  };
  sheet.walkRules((rule) => {
    if (rule.parent.name === "keyframes") return;
    rule.selectors = rule.selectors.filter(meets);
    if (!rule.selector) rule.remove();
  });
  const empty = () =>
    sheet.walkAtRules((rule) => {
      if (rule.nodes?.length === 0) rule.remove();
    });
  empty();
  empty();
  const used = new Set();
  sheet.walkDecls(/^animation/, (decl) => {
    for (const word of decl.value.split(/[\s,]+/)) used.add(word);
  });
  sheet.walkAtRules("keyframes", (rule) => {
    if (!used.has(rule.params)) rule.remove();
  });
  return sheet.toString();
}

const steps = (words) => words.steps.map((step) => `<li>${step}</li>`).join("");

async function content() {
  const { drawing, drill, highlightNames, sheet, skated, topic, workout } =
    await renderModule("../plus/drawings.ts");
  const early = topic("onTime");
  const net = topic("goalieSet");
  const scout = topic("scout2");
  const film = JSON.parse(
    readFileSync(join(root, "scripts/fixtures/replay-rink.json"), "utf8"),
  );
  const { late, other, line } = skated(film.parts);
  const over = late.findIndex(([x]) => x < 75);
  const now = Math.round(late.length * 0.58);
  // One play in three parts, end to end, under the names the replay gives such moments.
  const clips = [highlightNames.pass, highlightNames.shot, highlightNames.goal];
  /** The shift they are from. */
  const watched = 5;
  const lengths = [4, 5, 3, 5, 4, 6, 4, 5];
  const values = {
    mark: MARK,
    "early.wrong": early.wrong,
    "early.right": early.right,
    "early.steps": steps(early),
    "early.ice": drawing("onTime", "show", {
      half: true,
      view: "36 34 84 54",
      still: 62,
      label: "Number 8 swings wide and crosses the blue line after the puck.",
    }),
    "net.wrong": net.wrong,
    "net.right": net.right,
    "net.steps": steps(net),
    "net.ice": drawing("goalieSet", "show", {
      // The film beside it has the goalie in white and the shooters in navy.
      ours: "northshore-light",
      theirs: "ice-owls-dark",
      view: "0 -1 66 73",
      still: 78,
      label: "The goalie follows the pass and is set before the shot.",
    }),
    "scout.wrong": scout.wrong,
    "scout.right": scout.right,
    "scout.observed": scout.observed,
    "scout.action": scout.action,
    "scout.avoid": drawing("scout2", "avoid", {
      view: "4 -1 78 54",
      still: 65,
      label: "The high wing follows the passer and leaves the point open.",
    }).replace('class="ice"', 'class="ice" data-when="avoid"'),
    "scout.show": drawing("scout2", "show", {
      view: "4 -1 78 54",
      still: 65,
      label: "The high wing closes on the point as the puck gets there.",
    }).replace('class="ice"', 'class="ice" data-when="show"'),
    clips: clips
      .map(
        (name, i) =>
          `<label><input type="radio" name="clip" value="${i}"${i === 0 ? " checked" : ""}><img src="/hone/clip-${i}.webp" width="768" height="432" alt="" loading="lazy" decoding="async"><video width="768" height="432" muted playsinline preload="none" data-src="/hone/clip-${i}.mp4" aria-hidden="true"></video><span>${name}</span></label>`,
      )
      .join(""),
    shifts: lengths
      .map(
        (long, i) =>
          `<i${i === watched ? " data-watched" : ""} style="--long:${long}"></i>`,
      )
      .join(""),
    rink: `<svg class="ice p-rink__ice" viewBox="-7 -2 214 89" role="img" aria-label="Number 8 skates from his own side of center, over the blue line and into the far corner." data-line='${JSON.stringify(late)}'><g transform="translate(6.7 0) skewX(-9)">${sheet}<path class="ice__other" d="${line(other)}"/><path class="ice__way" pathLength="100" d="${line(late)}"/><g class="p-over" transform="translate(${late[over]})"><circle r="2.6"/><text transform="skewX(9)" x="4" y="-4">${early.wrong}</text></g><g class="ice__man" data-me transform="translate(${late[now]})"><g transform="skewX(9)"><svg x="-7" y="-7" width="14" height="14" viewBox="0 0 200 200"><use href="#s-ice-owls-dark-8"/></svg></g></g></g></svg>`,
    lamps: '<li aria-label="Not skated"></li>'.repeat(5),
    "drill.title": drill.title,
    "drill.facts": `${drill.minutes} minutes, ${drill.min} to ${drill.max} skaters, ${drill.gear}`,
    // The first sentence; the rest is for somebody already on the ice.
    "drill.target": drill.target.split(/(?<=\.) /)[0],
    "workout.title": workout.title,
    "workout.facts": `${workout.minutes} minutes at home`,
    "workout.list": workout.list,
  };
  return (html) =>
    html.replace(/\{\{([\w.]+)\}\}/g, (_, name) => {
      if (!(name in values)) throw new Error(`Nothing to put in ${name}`);
      return values[name];
    });
}

async function dressed(name) {
  const sprite = await renderModule("../home/sprite.tsx");
  const fill = await content();
  const { body, symbols } = expand(fill(file(name)), sprite, () => "", STATES);
  const html = `<svg class="sprite" aria-hidden="true"><defs>${symbols}</defs></svg>${body.replace(/^<body[^>]*>|<\/body>$/g, "")}`;
  const home = readFileSync(
    join(import.meta.dirname, "../home/home.css"),
    "utf8",
  );
  return { html, css: `${worthKeeping(home, html)}${file("plus.css")}` };
}

/** The picture of a pasted link. */
export async function plusShare() {
  const { html, css } = await dressed("share.html");
  return `<!doctype html><meta charset="utf-8"><style>${css}${file("share.css")}</style>${html}`;
}

export async function buildPlus() {
  const { html, css } = await dressed("page.html");
  const asset = await scriptOf("../plus/client.mjs");
  const { code } = transformSync(css, {
    loader: "css",
    minify: true,
    target: "es2022",
  });
  const metadata = file("metadata.html")
    .replaceAll("{{home}}", publicUrl("/hone+", CANONICAL_ORIGIN))
    .replaceAll(
      "{{share}}",
      publicUrl("/brand/hone-plus-og.png", CANONICAL_ORIGIN),
    )
    .replaceAll(
      "{{share-alt}}",
      "What went wrong Thursday? Number 8 is over the blue line before the puck.",
    );
  const page = `<!doctype html><html lang="en" data-app="home" data-noscript>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${metadata}
${["archivo-latin", "inter-latin"].map((name) => `<link rel="preload" href="/fonts/${name}.woff2" as="font" type="font/woff2" crossorigin>`).join("")}
<style>${code.trim()}</style>
<script>${textSize}document.documentElement.removeAttribute("data-noscript")</script>
${asset.tag}</head><body>${html}</body></html>`;
  const leftover = page.match(/\{\{[^}]*\}\}/g);
  if (leftover) throw new Error(`Unexpanded tokens: ${leftover.join(", ")}`);
  return { page, asset };
}

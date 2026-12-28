// Builds the guides at /docs into web/generated/docs.json. Each page under
// pages/ is an HTML fragment with a head block; the sidebar, previous and next
// links and "On this page" come from those head blocks, so a page is one file.
// The Worker fills {{install}} per request and serves each page with a policy
// admitting only the exact styles and scripts used by that page.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, transformSync } from "esbuild";
import postcss from "postcss";
import { renderToStaticMarkup } from "react-dom/server";
import { resources as uiResources } from "../../packages/ui/llms.mjs";
import { buildUi } from "../../scripts/build-ui.mjs";
import { DELETE_ACCOUNT } from "../../src/core/app-head.ts";
import {
  APP_NAMES,
  appGround,
  interfaceMarkPath,
} from "../../src/core/app-names.ts";
import {
  DOWNLOADS_URL,
  FDROID_URL,
  TESTFLIGHT,
} from "../../src/core/downloads.ts";
import { KIT_SHEET } from "../../src/core/kit-tags.ts";
import { publicUrl } from "../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import {
  downloadLinks,
  openInBrowser,
  platformMark,
} from "../download-links.ts";
import { emojiDefs } from "../site/emoji.mjs";
import { icon as lineIcon } from "../site/home/parts.mjs";
import { textSize } from "../site/text-size.mjs";
import { buildDevelopment } from "./development/build.mjs";
import { frame, guideCard, marks, paint, plain, start } from "./frame.mjs";
import { headings } from "./headings.mjs";
import { homeStyles, prune } from "./look.mjs";
import { PLUS_MARK } from "./plus-mark.mjs";

/** The live examples and the layers they open, which bring their own styles. */
const EXAMPLES = "article *, :where([data-base-ui-portal] *)";

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(DIR, "../..");
const PAGES = join(DIR, "pages");
const PUBLIC = join(ROOT, "public");
const EMOJI = join(ROOT, "assets/emojis");

/** The guides, in sidebar order. A page's `group` names one of these, or `home` or `none`. */
const GROUPS = [
  ["player", "Players"],
  ["captain", "Captains and Alternates"],
  ["sharpeners", "Sharpeners"],
  ["admin", "Managers"],
  ["start", "Getting started"],
  ["personal", "Account and phone"],
  ["discord", "Discord messages"],
  ["development", "Development"],
];
const GROUP_NAMES = new Map(GROUPS);
/** What people call the thing they are looking for. The first hit for each is its guide. */
const EVERYDAY = {
  "/docs/start":
    "add bot, add the bot, add to discord, invite bot, bot, install, price, cost, free",
  "/docs/start/requirements": "remove, remove bot, uninstall",
  "/docs/start/account": "delete, delete my data",
  "/docs/player/app": "parking, directions",
  "/docs/player/games": "locker, locker room, dressing room, late",
  "/docs/player/team": "sub, beer, beer duty, snacks",
};
// The Hone+ guide is public and unlisted: it links only to itself, and no list names it.
const UNLISTED = "plus";
const UNLISTED_NAMES = new Map([[UNLISTED, "Hone+"]]);
// On a wide window a title ends short of the sign, which is 131 by 80 with 40px of black at each side.
const PLUS_STYLE =
  ".site{--accent:#12e8ca}.top38{position:relative}.hplus{position:absolute;top:7px;right:var(--side);padding:6px 16px;background:#000;color:var(--accent);clip-path:polygon(12% 0,100% 0,88% 100%,0 100%)}.hplus svg{display:block;width:auto;height:22px;fill:currentColor}@media (min-width:600px) and (max-width:1099px){.top38--page .big{padding-top:60px}}@media (min-width:1100px){.site{--mark:clamp(44px,6vw,92px)}.hplus{top:26px;padding:18px 40px}.hplus svg{height:var(--mark)}.top38 .big>span{font-size:min(var(--wide)*(97cqi - var(--mark)*1.64 - 80px)/100,var(--cap))}}}" +
  // A message stands beside its words, and a table's first column holds its lines.
  ".beside:has(>.dc){grid-template-columns:minmax(0,1fr) minmax(0,420px)}.prose .beside>.dc{grid-column:2;grid-row:1/span 2;margin:0}@media (max-width:999px){.beside:has(>.dc){grid-template-columns:minmax(0,1fr);grid-template-rows:none}.prose .beside>.dc{grid-column:1;grid-row:auto}}@media (min-width:768px){.prose .tbl td:first-child{width:1%;white-space:nowrap}}";
const FIELDS = ["title", "description", "group", "order"];
/** The pages outside /docs that a guide may link to. */
const SITE_ROUTES = new Set([
  "/",
  "/terms",
  "/privacy",
  "/rinks",
  "/signin",
  DELETE_ACCOUNT,
  "/bot",
  "/emojis",
  "/icon.svg",
]);
const fail = (file, message) => {
  throw new Error(`${relative(ROOT, file)}: ${message}`);
};

/* ---------- Sources ---------- */

function walk(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return walk(path);
      return name.endsWith(".html") ? [path] : [];
    });
}

/** pages/index.html is /docs, pages/start/index.html is /docs/start, pages/start/roles.html is /docs/start/roles. */
function urlOf(file) {
  const rel = relative(PAGES, file)
    .replace(/\\/g, "/")
    .replace(/\.html$/, "");
  const path = rel === "index" ? "" : rel.replace(/\/index$/, "");
  return path ? `/docs/${path}` : "/docs";
}

function readPage(file) {
  const text = readFileSync(file, "utf8");
  const head = /^\s*<!--([\s\S]*?)-->/.exec(text);
  if (!head) fail(file, "no head block (<!-- title: ... -->) at the top");
  const meta = {};
  for (const line of head[1].split("\n")) {
    const at = line.indexOf(":");
    if (at < 0) {
      if (line.trim()) fail(file, `head line without a colon: ${line.trim()}`);
      continue;
    }
    meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  for (const field of FIELDS)
    if (!meta[field]) fail(file, `missing head field "${field}"`);
  if (
    meta.group !== "home" &&
    meta.group !== "none" &&
    meta.group !== UNLISTED &&
    !GROUP_NAMES.has(meta.group)
  )
    fail(
      file,
      `unknown group "${meta.group}"; use home, none or one of ${GROUPS.map(([k]) => k).join(", ")}`,
    );
  const order = Number(meta.order);
  if (!Number.isFinite(order)) fail(file, `order must be a number`);
  return {
    file,
    path: urlOf(file),
    title: meta.title,
    aliases: meta.aliases?.replace(/,\s+/g, ","),
    description: meta.description,
    group: meta.group,
    order,
    body: text.slice(head[0].length).trim(),
  };
}

const guideStyles = (css) =>
  css
    .replaceAll("./fonts/", "/fonts/")
    .replace(/:where\(\[data-sharpen-ui\]\) (?=[.a-z])/g, "");
const compact = (code, loader) =>
  transformSync(code, { loader, minify: true, target: "es2022" }).code;

// The renderer resolves the package unpacked from the very archive readers download.
// Each build imports a private, short-lived module, including during parallel previews.
const ui = await buildUi();
const generated = join(ROOT, "web/generated");
const stage = mkdtempSync(join(generated, ".guide-"));
/** The outermost elements of a page's text, in order. */
function outline(html) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (const tag of html.matchAll(/<(\/?)([a-z][\w-]*)[^<>]*?(\/?)>/g)) {
    const [text, close, name, self] = tag;
    const alone = self || /^(?:br|hr|img|input|source|wbr)$/.test(name);
    if (depth === 0) start = tag.index;
    if (!alone) depth += close ? -1 : 1;
    if (depth === 0) parts.push({ name, start, end: tag.index + text.length });
  }
  // An element left open would take the rest of the page with it.
  if (depth !== 0)
    throw new Error(
      `an element is not closed: ${html.slice(start, start + 80)}`,
    );
  return parts;
}

/**
 * A phone picture that follows words stands beside them, not alone under them.
 * On a phone it follows the first of them, so it shows early.
 */
function besidePhones(html) {
  const parts = outline(html);
  let out = "";
  let done = 0;
  parts.forEach((part, at) => {
    if (
      part.name !== "figure" ||
      !/class="shot phone"/.test(html.slice(part.start, part.end).split(">")[0])
    )
      return;
    let first = at;
    // A table arrives wrapped in its own box, which counts as words too.
    const words = /^<(?:p|ol|ul|table|div class="tbl)[\s>"]/;
    while (first > 0 && words.test(html.slice(parts[first - 1].start))) first--;
    if (first === at || parts[first].start < done) return;
    const from = parts[first].start;
    const split = parts[first].name === "p" ? parts[first].end : part.start;
    // The steps that follow fill the room beside a tall screen.
    const next = parts[at + 1];
    const steps = next ? html.slice(next.start, next.end) : "";
    const more =
      /^<ol class="steps"/.test(steps) && !steps.includes("<figure")
        ? steps
        : "";
    const rest = html.slice(split, part.start).trim() + more;
    out += `${html.slice(done, from)}<div class="beside"><div>${html.slice(from, split)}</div>${html.slice(part.start, part.end)}${rest ? `<div>${rest}</div>` : ""}</div>`;
    done = more ? next.end : part.end;
  });
  return out + html.slice(done);
}

/**
 * A guide in parts. The first steps, or the first section, stand on a field in the
 * group's paint; a long section keeps its later subheadings on black.
 */
function sections(html, look) {
  const parts = outline(html);
  const groups = [[]];
  for (const part of parts) {
    if (part.name === "h2") groups.push([]);
    groups.at(-1).push(part);
  }
  const text = (some) =>
    some.length ? html.slice(some[0].start, some.at(-1).end) : "";
  const words = (some) => text(some).replace(/<[^>]+>/g, "").length;
  const painted = html.includes('class="whos"')
    ? -1
    : groups.length === 1 || /class="steps"/.test(text(groups[0]))
      ? 0
      : 1;
  // The title is a field already: nothing but words stands right under it.
  const field =
    painted === groups.findIndex((some) => some.length) ? -1 : painted;
  const wrap = (some, kind = "", attrs = "") =>
    some.length
      ? `<section class="part${kind}"${attrs}>${text(some)}</section>`
      : "";
  return groups
    .map((group, at) => {
      if (at !== field) return wrap(group, at ? "" : " part--lead");
      const cut = group.findIndex(
        (part, i) =>
          part.name === "h3" &&
          words(group.slice(0, i)) > 450 &&
          words(group.slice(i)) > 350,
      );
      const end = cut < 0 ? group.length : cut;
      return (
        early(wrap(group.slice(0, end), " field38", look)) +
        wrap(group.slice(end), " part--more")
      );
    })
    .join("")
    .replace(
      /<h2([^>]*)>([\s\S]*?)<\/h2>/g,
      (_, attrs, inner) => `<h2${attrs}><span>${inner}</span></h2>`,
    );
}

/** The first section's picture follows its first paragraph, so a phone shows it soon. */
const early = (html) =>
  html.replace(
    /^(<section[^>]*>\s*<h2[^>]*>.*?<\/h2>\s*<p\b[^>]*>.*?<\/p>)((?:\s*<p\b[^>]*>.*?<\/p>)+)\s*(<div class="pair">.*?<\/div>)/s,
    (_, first, rest, pair) => `${first}${pair}${rest}`,
  );

/** The paints of the roles, for the table that compares them. */
const ROLE_PAINTS = [
  ' data-app="stride" data-paint="accent"',
  ' data-app="rally" data-paint="accent"',
  ' data-app="grind" data-paint="accent"',
  ' data-paint="snow"',
  ' data-app="office" data-paint="accent"',
  ' data-paint="ice-owls"',
];
/** `<table class="by-role">`: each row is a field, its first cell the heading. */
function byRole(file, html) {
  return html.replace(
    /<table class="by-role">([\s\S]*?)<\/table>/g,
    (_, inner) => {
      const caption = /<caption>([\s\S]*?)<\/caption>/.exec(inner)?.[1];
      const rows = [...inner.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
        .map(([, row]) =>
          [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]),
        )
        .filter((cells) => cells.length);
      if (!caption || rows.length !== ROLE_PAINTS.length)
        fail(file, "the table by role needs a caption and a row for each role");
      return `<ul class="whos" role="list" aria-label="${esc(caption)}">${rows
        .map(
          ([role, how, where], at) =>
            `<li class="who field38"${ROLE_PAINTS[at]}><h3>${role}</h3><p>${how}</p><p><strong>${where}</strong></p></li>`,
        )
        .join("")}</ul>`;
    },
  );
}

/** The way from a group's guides into its app. */
const APP_OF = {
  player: [APP_NAMES.player, "/apps/player"],
  captain: [APP_NAMES.gameday, "/apps/gameday"],
  sharpeners: [APP_NAMES.sharpening, "/apps/sharpening"],
  admin: [APP_NAMES.dashboard, "/dashboard"],
};
function wayIn(group) {
  if (group === "start")
    return { label: "Add to Discord", href: "{{install}}" };
  const app = APP_OF[group];
  return (
    app && {
      label: `Open ${app[0]}`,
      href: publicUrl(app[1], CANONICAL_ORIGIN),
    }
  );
}

async function renderer() {
  const outfile = join(stage, "frame.mjs");
  try {
    await build({
      entryPoints: [join(DIR, "frame.tsx")],
      outfile,
      bundle: true,
      alias: { "@sharpen/ui": ui.directory },
      platform: "node",
      format: "esm",
      packages: "external",
    });
    return await import(pathToFileURL(outfile));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
const { faceoff, rinkGuides, symbols, messageExamples } = await renderer();
const {
  pages: examples,
  files,
  archive,
  starter,
} = await buildDevelopment(ui, (css) => compact(guideStyles(css), "css"));
const tags = {
  path: KIT_SHEET,
  src: "/assets/stride-tags.pdf",
  name: "stride-tags.pdf",
  digest: createHash("sha256")
    .update(readFileSync(join(PUBLIC, "assets", "stride-tags.pdf")))
    .digest("base64"),
};
/** Where the search finds the headings. */
const SEARCH = "/docs/search.json";
const resources = new Set([
  SEARCH,
  archive.path,
  starter.path,
  tags.path,
  ...Object.keys(files),
]);
const pages = [
  ...walk(PAGES).map(readPage),
  ...examples.map((page) => ({
    ...page,
    file: join(DIR, "development/build.mjs"),
    group: "development",
  })),
];
for (const path of Object.keys(EVERYDAY)) {
  const page = pages.find((one) => one.path === path);
  if (!page) throw new Error(`everyday words for no page: ${path}`);
  page.words = EVERYDAY[path];
}
const byPath = new Map();
for (const page of pages) {
  if (byPath.has(page.path) || resources.has(page.path))
    fail(page.file, `two pages at ${page.path}`);
  byPath.set(page.path, page);
}
if (!byPath.has("/docs"))
  throw new Error("web/docs/pages/index.html is missing");

/* ---------- Navigation ---------- */

const listed = (group) =>
  pages
    .filter((p) => p.group === group)
    .sort((a, b) => a.order - b.order || a.path.localeCompare(b.path));
const groups = GROUPS.map(([key, name]) => ({
  key,
  name,
  pages: listed(key),
})).filter((g) => g.pages.length);
const unlisted = listed(UNLISTED);
const unlistedNavigation = [{ key: UNLISTED, name: "Hone+", pages: unlisted }];
// The two source documents are direct links, outside the article sequence and sitemap.
const navigation = groups.map((group) =>
  group.key === "discord"
    ? {
        ...group,
        pages: [...group.pages, { path: "/emojis", title: "Emojis" }],
      }
    : group.key !== "development"
      ? group
      : {
          ...group,
          pages: [
            ...group.pages,
            { path: uiResources.instructions, title: "AGENTS.md" },
            { path: uiResources.index, title: "llms.txt" },
            { path: "/bot", title: "Our web crawler" },
          ],
        },
);
/** Reading order for previous and next: the home, then each guide as the rail
 * lists it. The developers' pages follow each other and end no player's way. */
const development = listed("development");
const sequence = [
  byPath.get("/docs"),
  ...navigation.flatMap((g) => (g.key === "development" ? [] : g.pages)),
];

// The Guide home links to the component directory. Individual chapters
// remain available from that directory, the sidebar and search.
const homeNavigation = navigation.map((group) => ({
  ...group,
  pages: group.pages.filter(
    ({ path }) => !path.startsWith(`${uiResources.guide}/`),
  ),
}));

const esc = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name, cls = "ic") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

/* ---------- Custom emoji (as web/site/build.mjs draws them) ---------- */

// An emoji drawn only as a picture is embedded once in its page's symbol and reused,
// from its WebP copy here: the PNG that Discord takes is four times the size.
function emojiSource(name) {
  for (const file of [name, `sharpen_${name}`]) {
    const svg = join(EMOJI, `${file}.svg`);
    if (existsSync(svg)) return readFileSync(svg, "utf8");
  }
  const picture = join(DIR, `emoji/${name}.webp`);
  if (existsSync(picture))
    return `<svg><image href="data:image/webp;base64,${readFileSync(picture).toString("base64")}" width="64" height="64"/></svg>`;
  return null;
}

/** Expands {{e:name}} and {{n:19 Kim rank_c}}; returns the html and the emoji it used. */
function expandEmoji(file, html) {
  const used = new Set();
  // A player's jersey number is always the jersey emoji: #7 uses number_07.
  const emo = (raw) => {
    const name = raw.startsWith("#")
      ? `number_${raw.slice(1).padStart(2, "0")}`
      : raw;
    if (!emojiSource(name)) fail(file, `unknown emoji "${raw}"`);
    used.add(name);
    return `<svg class="emo" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><use href="#e-${name}" width="64" height="64"/></svg>`;
  };
  html = html.replace(
    /\{\{n:(\d+) (\w+)(?: (\w+))?\}\}/g,
    (_, number, who, mark) =>
      `<span class="nw">${emo(`#${number}`)} ${who}${mark ? ` ${emo(mark)}` : ""}</span>`,
  );
  html = html.replace(/\{\{e:([#\w]+)\}\}/g, (_, raw) => emo(raw));
  for (const [, name] of html.matchAll(/href="#e-(\w+)"/g)) {
    if (!emojiSource(name)) fail(file, `unknown emoji "${name}"`);
    used.add(name);
  }
  return { html, used };
}

/* ---------- Images ---------- */

/** Reads the pixel size of a WebP or PNG, so every screenshot reserves its box. */
function imageSize(buf) {
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X")
      return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
    if (chunk === "VP8 ")
      return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
    if (chunk === "VP8L") {
      const bits = buf.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
  }
  if (buf.readUInt32BE(0) === 0x89504e47)
    return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  return null;
}

/* ---------- Blocks ---------- */

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function blocks(page, html) {
  const { file } = page;
  // Only answer demos respond to input. Illustrated controls are part of the picture.
  html = html.replace(
    /<button\b(?![^>]*data-answer=)[^>]*class="(btn [^"]*|btn)"[^>]*>([\s\S]*?)<\/button>/g,
    '<span class="$1">$2</span>',
  );
  if (/<h1[\s>]/.test(html))
    fail(file, "the h1 comes from the title field; use h2 and h3 in the body");

  html = byRole(file, html);
  html = html.replace(/\{\{platform:(ios|android)\}\}/g, (_, platform) =>
    renderToStaticMarkup(platformMark(platform)),
  );
  // A link target for every heading, focusable when reached by keyboard.
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const toc = [];
  html = html.replace(/<h2([^>]*)>([\s\S]*?)<\/h2>/g, (_, attrs, inner) => {
    let id = /\sid="([^"]+)"/.exec(attrs)?.[1];
    if (!id) {
      id = slug(inner);
      if (!id) fail(file, `a heading needs words: ${inner}`);
      if (ids.has(id)) fail(file, `two headings would share the id "${id}"`);
      ids.add(id);
      attrs += ` id="${id}"`;
    }
    toc.push([id, inner.replace(/<[^>]+>/g, "").trim()]);
    return `<h2${attrs} tabindex="-1">${inner}</h2>`;
  });

  // Subheadings: an id each so pages can link to them, unique on the page.
  html = html.replace(/<h3([^>]*)>([\s\S]*?)<\/h3>/g, (_, attrs, inner) => {
    if (/\sid="/.test(attrs)) return `<h3${attrs} tabindex="-1">${inner}</h3>`;
    const base = slug(inner);
    if (!base) fail(file, `a heading needs words: ${inner}`);
    let id = base;
    for (let n = 2; ids.has(id); n += 1) id = `${base}-${n}`;
    ids.add(id);
    return `<h3${attrs} id="${id}" tabindex="-1">${inner}</h3>`;
  });

  html = html.replace(/<button(?=[^>]*data-answer=)/g, "<button disabled");
  // Keep a semantic list with one visible step number per item.
  html = html.replace(/<ol class="steps">([\s\S]*?)<\/ol>/g, (_, items) => {
    let n = 0;
    const lis = items.replace(/<li>([\s\S]*?)<\/li>/g, (__, inner) => {
      n += 1;
      return `<li><div class="sc">${inner.trim()}</div></li>`;
    });
    if (!n) fail(file, "a steps list has no <li> items");
    return `<ol class="steps" role="list">${lis}</ol>`;
  });

  // Callouts: a lucide icon and a word for screen readers.
  html = html.replace(
    /<div class="(note|warn)">([\s\S]*?)<\/div>/g,
    (_, kind, inner) =>
      `<div class="${kind}" role="note">${lineIcon(kind === "note" ? "info" : "triangle-alert")}<div><span class="sr">${kind === "note" ? "Note" : "Warning"}: </span>${inner.trim()}</div></div>`,
  );

  // A line of its own to copy, then a value within a sentence. Monospace only here.
  html = html.replace(
    /<p><code>([^<]+)<\/code><\/p>/g,
    (_, value) =>
      `<div class="code38"><pre tabindex="0"><code data-value>${value}</code></pre><button type="button" class="btn code38__copy">Copy</button></div>`,
  );
  html = html.replace(
    /<code>([^<]+)<\/code>/g,
    (_, value) =>
      `<span class="code"><code>${value}</code><button type="button" class="cp button button--quiet icon-button" aria-label="Copy ${esc(value).replaceAll('"', "&quot;")}">${icon("copy", "ic c1")}${icon("check", "ic c2")}</button></span>`,
  );

  // Tables stack into labelled rows on small screens.
  html = html.replace(/<table>([\s\S]*?)<\/table>/g, (_, inner) => {
    const caption = /<caption>([\s\S]*?)<\/caption>/.exec(inner)?.[1];
    if (!caption) fail(file, "a table needs a <caption>");
    // Each cell carries its column name, shown when the rows stack on a phone.
    // Its words stay in one element, so that a link in them keeps its sentence.
    const heads = [...inner.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
      esc(m[1].replace(/<[^>]+>/g, "").trim()).replaceAll('"', "&quot;"),
    );
    // With two columns the heading and its value need no name between them.
    const named = heads.length > 2;
    const cells = inner
      .replaceAll("<th>", '<th scope="col">')
      .replace(/<tr>(?:(?!<\/tr>)[\s\S])*?<td[\s>][\s\S]*?<\/tr>/g, (row) => {
        let i = 0;
        return row.replace(/<td>([\s\S]*?)<\/td>/g, (cell, words) => {
          const label = heads[i];
          i += 1;
          return i > 1 && named && label
            ? `<td data-label="${label}"><div>${words}</div></td>`
            : cell;
        });
      });
    return `<div class="tbl" role="region" tabindex="0" aria-label="${esc(caption.replace(/<[^>]+>/g, ""))}"><table>${cells}</table></div>`;
  });

  html = html.replace(/\{\{mark:(\w+)\}\}/g, (_, app) => {
    if (!Object.hasOwn(APP_NAMES, app)) fail(file, `unknown app "${app}"`);
    return interfaceMarkPath(app, "snow");
  });
  html = html
    .replace(/\{\{downloads:(player|gameday)\}\}/g, (_, app) =>
      renderToStaticMarkup(downloadLinks(app)),
    )
    // The apps side by side: the phones by their names, the stores further on.
    .replace(/\{\{get:(player|gameday)\}\}/g, (_, app) =>
      renderToStaticMarkup(downloadLinks(app, { stores: false })),
    )
    .replace(
      /\{\{get:(sharpening|dashboard)\}\}/g,
      (_, app) =>
        `<div class="download-links">${renderToStaticMarkup(openInBrowser(app))}</div>`,
    )
    .replaceAll("{{downloads}}", DOWNLOADS_URL)
    .replaceAll("{{fdroid}}", FDROID_URL)
    .replaceAll("{{testflight:player}}", TESTFLIGHT.player)
    .replaceAll("{{testflight:gameday}}", TESTFLIGHT.gameday);
  // Screenshots: the file exists, has alt text and reserves its box.
  html = html.replace(/<img\b([^>]*)>/g, (_, attrs) => {
    const src = /\ssrc="([^"]+)"/.exec(attrs)?.[1];
    if (!src?.startsWith("/"))
      fail(file, `an image needs a local src: ${attrs}`);
    const path = join(PUBLIC, src);
    if (!existsSync(path)) fail(file, `missing image ${src} (public${src})`);
    if (!/\salt="[^"]+"/.test(attrs)) fail(file, `${src} needs alt text`);
    if (!/\swidth=/.test(attrs)) {
      const size = imageSize(readFileSync(path));
      if (!size) fail(file, `cannot read the size of ${src}`);
      attrs += ` width="${size[0]}" height="${size[1]}"`;
    }
    if (!/\sloading=/.test(attrs)) attrs += ' loading="lazy" decoding="async"';
    return `<img${attrs}>`;
  });
  // The phone picture of a <picture> reserves its own box.
  html = html.replace(
    /<source\b([^>]*\ssrcset="(\/[^"]+)"[^>]*)>/g,
    (_, attrs, src) => {
      const path = join(PUBLIC, src);
      const size = existsSync(path) && imageSize(readFileSync(path));
      if (!size) fail(file, `missing image ${src} (public${src})`);
      return `<source${attrs} width="${size[0]}" height="${size[1]}">`;
    },
  );
  for (const [, src] of html.matchAll(/\ssrc="(\/[^"]+)"/g))
    if (!existsSync(join(PUBLIC, src))) fail(file, `missing file ${src}`);

  // Pictures are taken at two pixels to one and shown by the size of their letters:
  // a narrow sheet no wider than a sheet, a desktop page as wide as the column.
  html = html.replace(
    /<figure class="shot([^"]*)">(?=\s*(?:<picture>\s*<source\b[^>]*\swidth="(\d+)" height="(\d+)">\s*)?<img\b[^>]*\swidth="(\d+)"[^>]*\sheight="(\d+)")/g,
    (_, rest, tight, tall, w, h) => {
      const phone = tight ? `;--phone:${(tight / tall).toFixed(4)}` : "";
      const max = w <= 1018 ? 384 : w < 2000 ? w / 2 : 0;
      const wide = !rest.includes("phone") && !tight && !max ? " page" : "";
      return `<figure class="shot${rest}${wide}" style="--r:${(w / h).toFixed(4)};--n:${w / 2}${max ? `;--max:${max}px` : ""}${phone}">`;
    },
  );
  // A screenshot opens full size: a link to the file, and a lightbox with JavaScript.
  html = html.replace(/<figure class="shot[\s\S]*?<\/figure>/g, (figure) =>
    figure.replace(
      /(?:<picture>\s*<source\b[^>]*>\s*)?<img\b[^>]*\ssrc="([^"]+)"[^>]*>(?:\s*<\/picture>)?/g,
      (picture, src) => `<a class="zoom" href="${src}">${picture}</a>`,
    ),
  );
  for (const [figure] of html.matchAll(
    /<figure class="dc[ "][\s\S]*?<\/figure>/g,
  ))
    if (!/<figcaption/.test(figure))
      fail(file, "a Discord message needs a <figcaption> saying what it shows");
  for (const [div] of html.matchAll(
    /<div role="img"(?![^>]*aria-label=)[^>]*>/g,
  ))
    fail(file, `a drawing needs an aria-label: ${div}`);

  return { html, toc };
}

/* ---------- Pages ---------- */

const template = readFileSync(join(DIR, "layout.html"), "utf8");
const css = readFileSync(join(DIR, "docs.css"), "utf8");
const discord = readFileSync(join(DIR, "discord.css"), "utf8");
const downloads = readFileSync(join(DIR, "../brand/css/downloads.css"), "utf8");
// find.mjs is a module for the tests; in the page its functions stand ahead of the script.
const script = ["find.mjs", "docs.js"]
  .map((file) => readFileSync(join(DIR, file), "utf8"))
  .join("\n")
  .replace(/^export /gm, "");
// The Guide already opts the full document into the same published styles.
// Keep the guard on universal and pseudo selectors that can match html itself.
if (!/<html\b[^>]*\bdata-sharpen-ui\b/.test(template))
  throw new Error("The Guide root must opt into SharpenUI");
const clockFaces = postcss
  .parse(readFileSync(join(DIR, "../../packages/ui/src/segment.css"), "utf8"))
  .nodes.filter((node) => node.type === "atrule" && node.name === "font-face")
  .join("\n");
// The download buttons still use the package's tokens and buttons.
const articleStyles = postcss.parse(
  guideStyles(ui.stylesFor(["tokens-old", "tokens", "buttons"])),
);
// An article is one loud page without a painted field.
articleStyles.walkRules((rule) => {
  if (rule.selectors.every((one) => /\[data-(paint|volume|scheme)/.test(one)))
    rule.remove();
});
articleStyles.walkAtRules("layer", (layer) => {
  if (!["components", "features"].includes(layer.params)) return;
  layer.walkRules((rule) => {
    if (!/\.(button|icon-button)\b/.test(rule.selector)) rule.remove();
  });
});
const hash = (body) =>
  `'sha256-${createHash("sha256").update(body).digest("base64")}'`;

function exampleScript(page, { src, integrity }) {
  if (
    page.group !== "development" ||
    !/^\/assets\/[a-z0-9-]+-[a-f0-9]{8}\.js$/.test(src) ||
    integrity !==
      `sha384-${createHash("sha384")
        .update(readFileSync(join(PUBLIC, src)))
        .digest("base64")}`
  )
    fail(page.file, "invalid example bundle or integrity hash");
  return `<script defer src="${src}" integrity="${integrity}"></script>`;
}

function exampleStyles(page, { src, integrity }) {
  if (
    page.group !== "development" ||
    !/^\/assets\/[a-z0-9-]+-[a-f0-9]{8}\.css$/.test(src) ||
    integrity !==
      `sha384-${createHash("sha384")
        .update(readFileSync(join(PUBLIC, src)))
        .digest("base64")}`
  )
    fail(page.file, "invalid example styles or integrity hash");
  return `<link rel="stylesheet" href="${src}" integrity="${integrity}">\n`;
}

/** A page's policy admits its inline code by hash, so each block is that text. */
function oneBlockEach(file, html, fill, bundles) {
  for (const tag of ["script", "style"]) {
    const bodies = [
      ...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
    ];
    const count = (html.match(new RegExp(`<${tag}[\\s>]`, "g")) ?? []).length;
    if (
      bodies.length !== 1 ||
      count !== (tag === "script" ? 1 + bundles : 1) ||
      bodies[0][1] !== fill[tag]
    )
      fail(file, `unexpected ${tag} block`);
  }
}

// A regular article and an interactive example have the same size limit.
const MAX_PAGE = 160_000;
const MAX_KIT = 200_000;
const built = {};
const index = [];
const csp = {};
// What the search reads beside the links: each listed guide's headings, then the rinks.
const sought = [];
for (const page of pages) {
  const dev = page.group === "development",
    home = page.group === "home";
  const scripts = page.scripts ?? [];
  if (scripts.length !== (dev ? 2 : 0))
    fail(page.file, "unexpected example scripts");
  const { html: withEmoji, used } = dev
    ? { html: page.body, used: new Set() }
    : expandEmoji(
        page.file,
        messageExamples(page.body, page.group === UNLISTED),
      );
  // Keep example source and server-rendered React untouched. Only extract the headings.
  let body, toc;
  if (dev) {
    body = page.body;
    toc = [
      ...body.matchAll(/<h2\b[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g),
    ].map(([, id, text]) => [id, text.replace(/<[^>]+>/g, "").trim()]);
  } else if (home) {
    body = page.body;
    toc = [];
  } else {
    const block = blocks(page, withEmoji);
    toc = block.toc;
    const text = block.html
      .replace(
        />([^<]*)</g,
        (_, t) => `>${t.replace(/(\d:\d\d) (AM|PM)\b/g, "$1\u00a0$2")}<`,
      )
      .replaceAll("{{rink:faceoff}}", faceoff);
    body = sections(besidePhones(text), paint(page.group, page.path));
  }
  const hidden = page.group === UNLISTED;
  if (!dev && !home && !hidden && page.group !== "none")
    sought.push({
      path: page.path,
      parts: headings(body, [page.aliases, page.words].join()),
    });
  const order = hidden ? unlisted : dev ? development : sequence;
  const at = order.indexOf(page);
  const shell = (
    home
      ? start({ page, groups: homeNavigation, every: navigation })
      : frame({
          page,
          groups: hidden ? unlistedNavigation : navigation,
          names: hidden ? UNLISTED_NAMES : GROUP_NAMES,
          toc,
          prev: order[at - 1],
          next: at < 0 ? undefined : order[at + 1],
          app: wayIn(page.group),
          hasShots: !dev && body.includes('class="zoom"'),
          sign: hidden ? PLUS_MARK : "",
        })
  ).replace("{{slot:body}}", () => (dev ? "{{slot:body}}" : body));
  // An example brings its own base rules; the frame around it keeps the site's.
  const look = homeStyles(shell, dev ? EXAMPLES : "");
  const whole = dev ? shell.replace("{{slot:body}}", () => body) : shell;
  const packaged = !dev && body.includes('class="download-links"');
  const fill = {
    title: `${home ? "Guides" : esc(page.title)} · Sharpen`,
    description: esc(page.description),
    canonical: publicUrl(page.path, CANONICAL_ORIGIN),
    theme: appGround("launcher"),
    shareImage: publicUrl(
      hidden
        ? "/brand/hone-plus-og.png"
        : home
          ? "/brand/sharpen-og.png"
          : guideCard(page.path),
      CANONICAL_ORIGIN,
    ),
    alternate:
      (page.markdown
        ? `<link rel="alternate" type="text/markdown" href="${esc(page.markdown)}">`
        : "") +
      (hidden
        ? ""
        : `<link rel="alternate" type="application/json" href="${SEARCH}">`),
    robots:
      page.group === "none" || hidden
        ? '<meta name="robots" content="noindex">\n'
        : "",
    style: compact(
      [
        packaged && articleStyles.toString(),
        look,
        prune(css, whole, { script, apart: dev ? EXAMPLES : "" }),
        body.includes('class="dc') &&
          prune(discord, whole, { script, within: ".dc" }),
        body.includes('class="download-links"') && downloads,
        body.includes("ice-digits") && clockFaces,
        page.css,
        hidden && PLUS_STYLE,
      ]
        .filter(Boolean)
        .join("\n"),
      "css",
    ),
    script: compact(
      textSize +
        (page.bookmarks ? `if (!${page.bookmarks}) { ${script} }` : script),
      "js",
    ),
    sheet: page.sheet ? exampleStyles(page, page.sheet) : "",
    symbols: symbols(whole) + marks(whole),
    frame: whole,
    examples: scripts.map((script) => exampleScript(page, script)).join(""),
    emoji: emojiDefs(used, emojiSource),
  };
  const html = template.replace(/\{\{slot:(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(fill, key))
      throw new Error(`layout.html: unknown slot ${key}`);
    return fill[key];
  });
  // A script finds its parts by id, so a heading must not take one of theirs.
  const ids = [...html.matchAll(/<[a-z][^<>]*?\sid="([^"]+)"/g)].map(
    (m) => m[1],
  );
  const twice = ids.filter((id, at) => ids.indexOf(id) !== at);
  if (twice.length) fail(page.file, `two elements with id ${twice.join(", ")}`);
  // The Worker fills these two public links per request.
  for (const [, before, token, after] of html.matchAll(
    /(.{0,7})(\{\{(?:install|signin)\}\})(.?)/g,
  )) {
    if (!before.endsWith(' href="') || after !== '"')
      fail(page.file, `${token} must be a whole href value: href="${token}"`);
  }
  const left = (html.match(/\{\{[^}]*\}\}/g) ?? []).filter(
    (token) => token !== "{{install}}" && token !== "{{signin}}",
  );
  if (left.length) fail(page.file, `unexpanded tokens: ${left.join(", ")}`);
  const limit = page.path === "/docs/kit" ? MAX_KIT : MAX_PAGE;
  if (Buffer.byteLength(html) > limit)
    fail(
      page.file,
      `the built page is ${Buffer.byteLength(html)} bytes; the limit is ${limit}`,
    );
  oneBlockEach(page.file, html, fill, scripts.length);
  csp[page.path] = {
    style: hash(fill.style),
    script: hash(fill.script),
    ...(scripts.length
      ? { bundle: scripts.map(({ integrity }) => `'${integrity}'`).join(" ") }
      : {}),
    ...(page.sheet ? { sheet: page.sheet.src } : {}),
  };
  built[page.path] = html;
  if (page.group !== "none" && !hidden) index.push(page.path);
}

// Every internal link and #fragment lands somewhere.
const idsOf = (html) =>
  new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
for (const page of pages) {
  const html = built[page.path];
  for (const [, href] of html.matchAll(/\shref="([^"]+)"/g)) {
    if (href === "#") fail(page.file, 'a link to "#"');
    const [path, fragment] = href.split("#");
    const target = path === "" ? page.path : path;
    if (path !== "" && !path.startsWith("/docs")) {
      if (
        path.startsWith("/") &&
        !SITE_ROUTES.has(path) &&
        !existsSync(join(PUBLIC, path))
      )
        fail(page.file, `dead link ${href}: not a site page`);
      continue;
    }
    // A screenshot's own file was checked when its image was.
    if (path.startsWith("/docs/img/") && existsSync(join(PUBLIC, path)))
      continue;
    if (!fragment && resources.has(target)) continue;
    const to = built[target];
    if (to === undefined) fail(page.file, `dead link ${href}`);
    if (fragment && !idsOf(to).has(fragment))
      fail(page.file, `dead link ${href}: no id "${fragment}" on ${target}`);
  }
}

/* ---------- The pages beside the guides ---------- */

const gallery = readFileSync(join(DIR, "../emojis.html"), "utf8")
  .replace(/\{\{icon:([a-z-]+)\}\}/g, (_, name) => lineIcon(name))
  .replaceAll("{{cone}}", () =>
    readFileSync(join(DIR, "../site/home/art/cone.svg"), "utf8").trim(),
  );
const beside = [
  { name: "terms", title: "Terms of use" },
  { name: "privacy", title: "Privacy policy" },
  { name: "bot", title: "Our web crawler" },
  { name: "emojis", title: "Emojis" },
];
const besideCss = readFileSync(join(DIR, "../beside.css"), "utf8");
const besideScript = readFileSync(join(DIR, "../emojis.js"), "utf8");
const besideHashes = {};
for (const { name, title } of beside) {
  const file = join(DIR, "..", `${name}.html`);
  const page = { path: `/${name}`, title, group: "development", file };
  let whole;
  if (name === "emojis")
    // The gallery is one of the pages about Discord messages.
    whole = frame({
      page: { ...page, group: "discord" },
      groups: navigation,
      names: GROUP_NAMES,
      toc: [...gallery.matchAll(/<h2 id="([^"]+)"[^>]*><span>([^<]+)/g)].map(
        ([, id, text]) => [id, text],
      ),
      prev: groups.find(({ key }) => key === "discord").pages.at(-1),
      article: gallery,
    });
  else {
    const { html, toc } = blocks(page, readFileSync(file, "utf8"));
    whole = plain({ title, body: html, prose: true, toc });
  }
  // A style attribute would loosen the policy: the title's own sizes go in the sheet.
  let sizes = "";
  whole = whole.replace(/ style="(--p:[^"]*)"/, (_, values) => {
    sizes = `.top38 .big{${values}}`;
    return "";
  });
  if (/<[^>]*\sstyle=/.test(whole)) fail(file, "a style attribute");
  const style = compact(
    `${homeStyles(whole)}\n${prune(`${css}\n${besideCss}`, whole, { script: `${script}${besideScript}` })}\n${sizes}`,
    "css",
  );
  // Only the guides' own host has the offline worker.
  const code = compact(
    textSize + script.replace(/navigator\.serviceWorker.*/, ""),
    "js",
  );
  const fill = {
    title: `${title} · Sharpen`,
    canonical: publicUrl(page.path, CANONICAL_ORIGIN),
    theme: appGround("launcher"),
    shareImage: publicUrl("/brand/sharpen-og.png", CANONICAL_ORIGIN),
    style,
    script: code,
    symbols: symbols(whole) + marks(whole),
    frame: whole,
  };
  const html = template
    .replace(/<meta [^>]*\{\{slot:description\}\}[^>]*>\n/g, "")
    .replace(/\{\{slot:(\w+)\}\}/g, (_, key) => fill[key] ?? "")
    .replace(
      "</head>",
      name === "emojis"
        ? `<link rel="alternate" type="application/json" href="/emojis/guides.json">\n<script type="module" src="/emojis.js"></script>\n</head>`
        : "</head>",
    );
  oneBlockEach(file, html, fill, name === "emojis" ? 1 : 0);
  besideHashes[name] = {
    attributes: false,
    style: hash(style),
    script: hash(code),
    ...(name === "emojis" ? { bundle: "'self'" } : {}),
  };
  save(`${name}.html`, html);
}
save("beside-csp.json", JSON.stringify(besideHashes));

// Readers of the generated file never see a partial build.
function save(name, contents) {
  const output = join(generated, name);
  if (existsSync(output) && readFileSync(output, "utf8") === contents) return;
  const temporary = `${output}.${process.pid}.tmp`;
  writeFileSync(temporary, contents);
  renameSync(temporary, output);
}
save(
  "docs.json",
  JSON.stringify({
    pages: built,
    index,
    csp,
    // What the offline worker may name.
    offline: Object.fromEntries(
      Object.entries(csp).filter(
        ([path]) => byPath.get(path)?.group !== UNLISTED,
      ),
    ),
    files,
    search: { path: SEARCH, guides: [...sought, ...rinkGuides()] },
    archive,
    starter,
    tags,
  }),
);

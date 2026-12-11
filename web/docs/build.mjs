// Builds the guides at /docs into web/generated/docs.json. Each page under
// pages/ is an HTML fragment with a head block; the sidebar, previous and next
// links and "On this page" come from those head blocks, so a page is one file.
// The Worker fills {{install}} per request and serves each page with a policy
// that admits the one inline style and the one inline script by hash.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(DIR, "../..");
const PAGES = join(DIR, "pages");
const SCENES = join(DIR, "scenes");
const PUBLIC = join(ROOT, "public");
const EMOJI = join(ROOT, "assets/emojis");
const ORIGIN = "https://sharpen.here";

/** The guides, in sidebar order. A page's `group` names one of these, or `home` or `none`. */
const GROUPS = [
  ["start", "Getting started"],
  ["admin", "Administration"],
  ["captain", "Captains and Alternates"],
  ["player", "Players"],
  ["reference", "Reference"],
];
const GROUP_NAMES = new Map(GROUPS);
const FIELDS = ["title", "description", "group", "order"];
/** Links the Worker fills per request from src/docs.ts: sign-in on the auth host, each app on its own host. */
const LINK_TOKENS = new Set([
  "{{signin}}",
  ...["admin", "gameday", "player", "sharpening"].map(
    (app) => `{{host:${app}}}`,
  ),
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
    description: meta.description,
    group: meta.group,
    order,
    role: meta.role ?? "",
    lede: meta.lede ?? "",
    scene: meta.scene ?? "",
    body: text.slice(head[0].length).trim(),
  };
}

const pages = walk(PAGES).map(readPage);
const byPath = new Map();
for (const page of pages) {
  if (byPath.has(page.path)) fail(page.file, `two pages at ${page.path}`);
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
/** Reading order for previous and next: the home, then each guide in sidebar order. */
const sequence = [byPath.get("/docs"), ...groups.flatMap((g) => g.pages)];

const esc = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name, cls = "ic") =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

function sidebar(current) {
  const link = (p, label = p.title) => {
    const on = p.path === current.path;
    return `<a class="edge-link${on ? " on" : ""}" href="${p.path}"${on ? ' aria-current="page"' : ""}>${on ? '<span class="blade" aria-hidden="true"></span>' : ""}${esc(label)}</a>`;
  };
  return `<ul class="toc-home"><li>${link(byPath.get("/docs"), "Guides")}</li></ul>${groups
    .map(
      (g) =>
        `<p class="grp">${esc(g.name)}</p><ul>${g.pages.map((p) => `<li>${link(p)}</li>`).join("")}</ul>`,
    )
    .join("")}`;
}

function pager(page) {
  const at = sequence.indexOf(page);
  if (at < 0) return "";
  const prev = sequence[at - 1];
  const next = sequence[at + 1];
  if (!prev && !next) return "";
  const side = (p, kind) =>
    p
      ? `<a class="${kind}" href="${p.path}"><span class="pl">${kind === "prev" ? "Previous" : "Next"}</span><span class="pt">${kind === "prev" ? icon("left") : ""}${esc(p.title)}${kind === "next" ? icon("right") : ""}</span></a>`
      : "<span></span>";
  return `<nav class="pager" aria-label="Previous and next">${side(prev, "prev")}${side(next, "next")}</nav>`;
}

/* ---------- Custom emoji (as web/site/build.mjs draws them) ---------- */

// An emoji drawn only as a PNG is embedded once in its page's symbol and reused.
function emojiSource(name) {
  for (const file of [name, `sharpen_${name}`]) {
    const svg = join(EMOJI, `${file}.svg`);
    if (existsSync(svg)) return readFileSync(svg, "utf8");
  }
  for (const file of [name, `sharpen_${name}`]) {
    const png = join(EMOJI, `${file}.png`);
    if (existsSync(png))
      return `<svg><image href="data:image/png;base64,${readFileSync(png).toString("base64")}" width="64" height="64"/></svg>`;
  }
  return null;
}

function symbol(name) {
  let s = emojiSource(name);
  if (s.startsWith("<svg><image "))
    return `<symbol id="e-${name}" viewBox="0 0 64 64">${s.slice(5, -6)}</symbol>`;
  const radius = /<feMorphology[^>]*radius="([\d.]+)"/.exec(s)?.[1];
  const filter = radius === "3.5" ? "k35" : "k";
  s = s
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<defs><filter id="k"[\s\S]*?<\/filter><\/defs>/, "");
  if (s.includes("<filter")) throw new Error(`Unexpected filter in ${name}`);
  s = s
    .replace(/url\(#k\)/g, `url(#${filter})`)
    .replace(/id="([^"]+)"/g, (_, id) => `id="${name}-${id}"`)
    .replace(/url\(#(?!k\)|k35\))([^)]+)\)/g, (_, id) => `url(#${name}-${id})`);
  return `<symbol id="e-${name}" viewBox="0 0 64 64">${s}</symbol>`;
}

const keyline = (id, r) =>
  `<filter id="${id}" filterUnits="userSpaceOnUse" x="-6" y="-6" width="76" height="76"><feMorphology in="SourceAlpha" operator="dilate" radius="${r}" result="d"/><feFlood flood-color="#0F161C"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;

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

/* ---------- Brand mark ---------- */

const MARK = join(ROOT, "assets/brand/four-reverse.svg");
const markPaths = [
  ...readFileSync(MARK, "utf8").matchAll(
    /<path d="([^"]+)"[^>]*fill="([^"]+)"/g,
  ),
];
if (markPaths.length !== 2) throw new Error("Brand mark must have two paths");
const bars = [
  ...markPaths[0][1]
    .split("Z")
    .filter(Boolean)
    .map((d) => [`${d}Z`, "currentColor"]),
  [markPaths[1][1], markPaths[1][2]],
]
  .map(
    ([d, fill], i) =>
      `<path class="bar bar-${i + 1}" d="${d}" fill="${fill}"/>`,
  )
  .join("");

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

/** Splits a heading's words so they can land one after another; only plain-text headings. */
const words = (text, cls) =>
  text
    .trim()
    .split(/\s+/)
    .map((w, i) => `<span class="${cls}" style="--i:${i}">${w}</span>`)
    .join(" ");

const PUCK =
  '<svg class="puck" viewBox="0 0 30 17" aria-hidden="true" focusable="false"><path d="M1 4.6v7.2c0 2.9 6.3 5.2 14 5.2s14-2.3 14-5.2V4.6z" fill="#2C353F"/><path d="M3.5 7.2v6.2M5.5 7.9v6.6M7.5 8.4v6.8M9.5 8.8v6.9M11.5 9v7M13.5 9.2v7M15.5 9.2v7M17.5 9.1v7M19.5 8.9v7M21.5 8.5v6.9M23.5 8v6.7M25.5 7.4v6.4M27.3 6.6v5.8" stroke="#46515C" stroke-width=".9"/><path d="M1 11.8c0 2.9 6.3 5.2 14 5.2s14-2.3 14-5.2" fill="none" stroke="#0F161C" stroke-width="1.6" opacity=".55"/><ellipse cx="15" cy="4.6" rx="14" ry="4.1" fill="#46515C"/><path d="M1 4.6c0 2.3 6.3 4.1 14 4.1s14-1.8 14-4.1" fill="none" stroke="#8E9AA5" stroke-width=".9"/></svg>';

function blocks(page, html) {
  const { file } = page;
  if (/<h1[\s>]/.test(html))
    fail(file, "the h1 comes from the title field; use h2 and h3 in the body");

  // Headings: an id for "On this page" and links, and words that land in turn.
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
    const text = /</.test(inner) ? inner : words(inner, "hw");
    return `<h2${attrs} data-once>${text}</h2>`;
  });

  // Subheadings: an id each so pages can link to them, unique on the page.
  html = html.replace(/<h3([^>]*)>([\s\S]*?)<\/h3>/g, (whole, attrs, inner) => {
    if (/\sid="/.test(attrs)) return whole;
    const base = slug(inner);
    if (!base) fail(file, `a heading needs words: ${inner}`);
    let id = base;
    for (let n = 2; ids.has(id); n += 1) id = `${base}-${n}`;
    ids.add(id);
    return `<h3${attrs} id="${id}">${inner}</h3>`;
  });

  // Steps: numerals lit by a puck passed down the list.
  html = html.replace(/<ol class="steps">([\s\S]*?)<\/ol>/g, (_, items) => {
    let n = 0;
    const lis = items.replace(/<li>([\s\S]*?)<\/li>/g, (__, inner) => {
      n += 1;
      return `<li><span class="num" data-n="${n}" aria-hidden="true">${n}</span><div class="sc">${inner.trim()}</div></li>`;
    });
    if (!n) fail(file, "a steps list has no <li> items");
    return `<div class="track" data-once><ol class="steps">${lis}</ol>${PUCK}</div>`;
  });

  // Callouts: a lucide icon and a word for screen readers.
  html = html.replace(
    /<div class="(note|warn)">([\s\S]*?)<\/div>/g,
    (_, kind, inner) =>
      `<div class="${kind}" role="note">${icon(kind === "note" ? "info" : "alert")}<div><span class="sr">${kind === "note" ? "Note" : "Warning"}: </span>${inner.trim()}</div></div>`,
  );

  // Copyable values: monospace only here, always with its copy button.
  html = html.replace(
    /<code>([^<]+)<\/code>/g,
    (_, value) =>
      `<span class="code"><code>${value}</code><button type="button" class="cp" aria-label="Copy ${value}">${icon("copy", "ic c1")}${icon("check", "ic c2")}</button></span>`,
  );

  // Tables scroll on their own at phone width.
  html = html.replace(/<table>([\s\S]*?)<\/table>/g, (_, inner) => {
    const caption = /<caption>([\s\S]*?)<\/caption>/.exec(inner)?.[1];
    if (!caption) fail(file, "a table needs a <caption>");
    return `<div class="tbl" role="region" tabindex="0" aria-label="${esc(caption.replace(/<[^>]+>/g, ""))}"><table>${inner}</table></div>`;
  });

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
  for (const [, src] of html.matchAll(/\ssrc="(\/[^"]+)"/g))
    if (!existsSync(join(PUBLIC, src))) fail(file, `missing file ${src}`);

  // Figures arrive once: screenshots rise, Discord messages tick in.
  html = html
    .replace(
      /<figure class="shot([^"]*)">/g,
      '<figure class="shot$1" data-once data-enter="rise">',
    )
    .replace(
      /<figure class="dc( [^"]*)?"([^>]*)>/g,
      '<figure class="dc$1"$2 data-once data-enter="tick">',
    );
  // A screenshot opens full size: a link to the file, and a lightbox with JavaScript.
  html = html.replace(/<figure class="shot[\s\S]*?<\/figure>/g, (figure) =>
    figure.replace(
      /<img\b[^>]*\ssrc="([^"]+)"[^>]*>/g,
      (img, src) => `<a class="zoom" href="${src}">${img}</a>`,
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

// A scene is web/docs/scenes/<name>.html with its CSS beside it in <name>.css.
// A page carries a scene's CSS only when it shows that scene.
function sceneHtml(file, name) {
  const path = join(SCENES, `${name}.html`);
  if (!existsSync(path))
    fail(file, `no scene named "${name}" in web/docs/scenes`);
  return readFileSync(path, "utf8").trim();
}
const sceneCss = (name) => {
  const path = join(SCENES, `${name}.css`);
  return existsSync(path) ? readFileSync(path, "utf8").trim() : "";
};

function doors() {
  const landings = groups
    .map((g) => byPath.get(`/docs/${g.key}`))
    .filter(Boolean);
  if (!landings.length) return "";
  return `<ul class="doors">${landings
    .map(
      (p) =>
        `<li><a href="${p.path}"><span class="dt">${esc(p.title)}</span>${p.role ? `<span class="dr">${esc(p.role)}</span>` : ""}${icon("right")}</a></li>`,
    )
    .join("")}</ul>`;
}

/* ---------- Pages ---------- */

const template = readFileSync(join(DIR, "layout.html"), "utf8");
const style = readFileSync(join(DIR, "docs.css"), "utf8").trim();
const script = readFileSync(join(DIR, "docs.js"), "utf8").trim();
const hash = (body) =>
  `'sha256-${createHash("sha256").update(body).digest("base64")}'`;

// A page stays small enough to load quickly on a phone at the rink. The kit
// is no guide: it holds every scene and block, so it gets more room.
const MAX_PAGE = 160_000;
const MAX_KIT = 200_000;
const built = {};
const index = [];
for (const page of pages) {
  const shown = new Set(page.scene ? [page.scene] : []);
  let body = page.body
    .replace("{{doors}}", doors)
    .replace(/\{\{scene:([a-z-]+)\}\}/g, (_, name) => {
      shown.add(name);
      return sceneHtml(page.file, name);
    });
  const { html: withEmoji, used: bodyEmoji } = expandEmoji(page.file, body);
  const { html: block, toc } = blocks(page, withEmoji);
  body = block;
  const drawing = expandEmoji(
    page.file,
    page.scene ? sceneHtml(page.file, page.scene) : "",
  );
  const used = new Set([...bodyEmoji, ...drawing.used]);

  const hero = `<header class="hero${drawing.html ? " has-scene" : ""}"><div class="hero-text"><h1>${words(esc(page.title), "w")}</h1>${page.role ? `<p class="role">${icon("people")}${esc(page.role)}</p>` : ""}${page.lede ? `<p class="lede">${esc(page.lede)}</p>` : ""}</div>${drawing.html}</header>`;
  const onPage = toc.length
    ? `<nav class="toc" aria-label="On this page"><p class="grp">On this page</p><ul>${toc.map(([id, text]) => `<li><a href="#${id}">${text}</a></li>`).join("")}</ul></nav>`
    : "";
  const fill = {
    title:
      page.path === "/docs"
        ? "Sharpen guides"
        : `${esc(page.title)}: Sharpen guides`,
    description: esc(page.description),
    canonical: `${ORIGIN}${page.path}`,
    robots:
      page.group === "none" ? '<meta name="robots" content="noindex">\n' : "",
    style: [style, ...[...shown].sort().map(sceneCss)]
      .filter(Boolean)
      .join("\n"),
    script,
    mark: bars,
    guides: page.path === "/docs" ? ' aria-current="page"' : "",
    sidebar: sidebar(page),
    hero,
    body,
    pager: pager(page),
    toc: onPage,
    emoji:
      keyline("k", 2.5) +
      keyline("k35", 3.5) +
      [...used].sort().map(symbol).join(""),
  };
  const html = template.replace(/\{\{slot:(\w+)\}\}/g, (_, key) => {
    if (!(key in fill)) throw new Error(`layout.html: unknown slot ${key}`);
    return fill[key];
  });
  // Sign-in and app links are filled per request, and only ever as a whole link.
  for (const [, before, token, after] of html.matchAll(
    /(.{0,7})(\{\{(?:signin|host:[^}]*)\}\})(.?)/g,
  )) {
    if (!LINK_TOKENS.has(token))
      fail(
        page.file,
        `unknown link ${token}; use ${[...LINK_TOKENS].join(", ")}`,
      );
    if (!before.endsWith(' href="') || after !== '"')
      fail(page.file, `${token} must be a whole href value: href="${token}"`);
  }
  const left = (html.match(/\{\{[^}]*\}\}/g) ?? []).filter(
    (token) => token !== "{{install}}" && !LINK_TOKENS.has(token),
  );
  if (left.length) fail(page.file, `unexpanded tokens: ${left.join(", ")}`);
  const limit = page.path === "/docs/kit" ? MAX_KIT : MAX_PAGE;
  if (Buffer.byteLength(html) > limit)
    fail(
      page.file,
      `the built page is ${Buffer.byteLength(html)} bytes; the limit is ${limit}`,
    );
  built[page.path] = html;
  if (page.group !== "none") index.push(page.path);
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
    if (path !== "" && !path.startsWith("/docs")) continue;
    // A screenshot's own file was checked when its image was.
    if (path.startsWith("/docs/img/") && existsSync(join(PUBLIC, path)))
      continue;
    const to = built[target];
    if (to === undefined) fail(page.file, `dead link ${href}`);
    if (fragment && !idsOf(to).has(fragment))
      fail(page.file, `dead link ${href}: no id "${fragment}" on ${target}`);
  }
}

// The policy admits exactly these blocks: one style and one script per page.
// Pages differ in style only by the scenes they show, so the hashes stay few.
const csp = { script: new Set(), style: new Set() };
for (const [path, html] of Object.entries(built)) {
  for (const tag of ["script", "style"]) {
    const bodies = [
      ...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
    ].map((m) => m[1]);
    if (
      bodies.length !== 1 ||
      (html.match(new RegExp(`<${tag}[\\s>]`, "g")) ?? []).length !== 1
    )
      throw new Error(`${path}: expected exactly one bare <${tag}> block`);
    if (bodies[0].includes("{{install}}"))
      throw new Error(`${path}: {{install}} inside a ${tag} block`);
    csp[tag].add(hash(bodies[0]));
  }
}

mkdirSync(join(DIR, "../generated"), { recursive: true });
writeFileSync(
  join(DIR, "../generated/docs.json"),
  JSON.stringify({
    pages: built,
    index,
    csp: { script: [...csp.script], style: [...csp.style] },
  }),
);

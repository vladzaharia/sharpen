// The frame of a guide: the home page's bar and foot, a painted title, the list
// of guides, this page's sections and the guides before and after it.
import { readFileSync } from "node:fs";
import { SCENE_ART } from "../../src/scene-art.ts";
import { icon } from "../site/home/parts.mjs";
import { foot, more, placeRows, places } from "../site/links.mjs";
import { markSvg } from "../site/mark.mjs";
import { markup, poster } from "./look.mjs";

const esc = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const mark = (name) =>
  `<svg class="mark" viewBox="${markup(name).box}" aria-hidden="true" focusable="false"><use href="#mark-${name}"/></svg>`;

// A phone number and a hyphenated word stay on one line; tags and code are left as they are.
const whole = (html) =>
  html.replace(
    /(<(script|style|svg|code|pre|option)\b[\s\S]*?<\/\2>|<[^>]*>)|\+1 \(\d{3}\) \d{3}-\d{4}|\b(?:[Ww]rap-up|[Dd]rop-in|[Gg]ame-day)\b/g,
    (found, tag) => tag ?? `<span class="nb">${found}</span>`,
  );

/** The marks that a page shows, once each. */
export const marks = (html) =>
  [...new Set([...html.matchAll(/href="#mark-([\w-]+)"/g)].map((m) => m[1]))]
    .map((name) => markup(name).symbol)
    .join("");

/** Each role's app: its paint and its mark. */
const ROLES = {
  player: ["stride", "stride"],
  captain: ["rally", "rally"],
  sharpeners: ["grind", "grind"],
  admin: ["office", "front-office"],
};
const PAINT = {
  start: "ice-owls",
  personal: "ice-owls",
  discord: "ice-owls-dark",
  development: "ice-owls",
  plus: "accent",
  none: "accent",
};
/** One piece of gear for each group, in the empty third of its heads. */
const GEAR = {
  player: "glove",
  captain: "net",
  sharpeners: "skate",
  admin: "clock",
  start: "sweater",
  personal: "puck",
  discord: "mask",
  development: "sticks",
  none: "puck",
};
export const gear = (group) =>
  GEAR[group]
    ? `<div class="gear38 gear38--${GEAR[group]}" aria-hidden="true">${readFileSync(new URL(`./gear/${GEAR[group]}.svg`, import.meta.url), "utf8").trim()}</div>`
    : "";
export const paint = (group, path = "") =>
  path.startsWith("/docs/development/sharpen-ui")
    ? ' data-paint="accent"'
    : ROLES[group]
      ? ` data-app="${ROLES[group][0]}" data-paint="accent"`
      : ` data-paint="${PAINT[group] ?? "steel"}"`;

/** The picture of a pasted link to a guide, made by scripts/guide-cards.mjs. */
export const guideCard = (path) =>
  `/guide-cards/${path.slice("/docs/".length).replaceAll("/", "-")}.png`;

const link = (page, current) =>
  `<a href="${page.path}"${page.path === current ? ' aria-current="page"' : ""}${page.aliases ? ` data-aliases="${esc(page.aliases)}"` : ""}${page.members ? ` data-members="${esc(page.members)}"` : ""}${page.words ? ` data-words="${esc(page.words)}"` : ""}>${esc(page.title)}</a>`;
const list = (pages, current) =>
  `<ul>${pages.map((page) => `<li>${link(page, current)}</li>`).join("")}</ul>`;

const search = (id) =>
  `<search class="seek38"><div class="find38"><label class="find__box"><span class="vh">Find a guide</span>${icon("search")}<input class="input" type="search" placeholder="Find a guide" autocomplete="off" enterkeyhint="search" aria-describedby="${id}"></label><button class="find38__x" type="button" aria-label="Clear" hidden>${icon("x")}</button></div><p class="vh" id="${id}" role="status"></p></search>`;
// The one empty form of a search, the rinks' too: the fact, the button, the net.
// A search has no score, so the net stands without its board.
const net = SCENE_ART.missing.replace(
  /<g data-p="board"[\s\S]*?(?=<g data-p="net")/,
  "",
);
const none = `<div class="nohits" hidden><p>No guides found</p><button class="btn" type="button">Clear search</button><div class="nohits__net">${net}</div></div>`;
// The second one on a page names its own netting.
const beside = none.replaceAll("er-mesh", "er-mesh-2");

const signIn = { href: "{{signin}}", label: "Sign in" };
export function bar(guides = false, account = signIn) {
  const current = guides ? "/docs" : "";
  const way = (kind) =>
    `<a class="${kind}" href="${account.href}">${account.label}</a>`;
  const add = (kind) =>
    `<a class="${kind}" href="{{install}}">Add to Discord</a>`;
  return `<a class="btn jump" href="#main">Skip to content</a><header class="h-bar"><div class="h-bar__in"><a class="h-logo" href="/">${markSvg("var(--mark-cut, var(--accent))")}Sharpen</a>${places(current)}${way("h-bar__link h-bar__account")}${add("btn btn--main only-wide")}${more}</div><nav class="menu h-menu" id="h-menu" popover aria-label="Menu">${placeRows(current)}${way("menu__row h-menu__account")}${add("btn btn--main h-menu__add")}</nav></header>`;
}

export function top({
  title,
  crumb = [],
  look = ' data-paint="steel"',
  kind = "top38--page",
  cap,
  after = "",
  group,
}) {
  const piece = gear(group);
  const big = poster(title, cap, group !== undefined);
  const path = crumb.length
    ? `<p class="crumb">${crumb.map((one) => (one.path ? `<a href="${one.path}">${esc(one.title)}</a>` : `<span>${esc(one.title)}</span>`)).join(icon("chevron-right"))}</p>`
    : "";
  return `<header class="slice top38 ${kind}${piece ? " top38--gear" : ""}"${look}>${path}${piece}<h1 class="big${big.tail ? " has-tail" : ""}" style="${big.style}">${big.html}</h1>${after}</header>`;
}

/** The sections of a long page, beside it or in a sheet. */
export const contents = (toc, back = "Back to guide") =>
  toc.length > 1
    ? `<nav class="here" id="contents" tabindex="-1" aria-label="On this page"><a class="btn back" href="#main">${back}</a><div class="here__in"><h2>On this page</h2><ul class="toc">${toc.map(([id, title]) => `<li><a href="#${id}">${title}</a></li>`).join("")}</ul></div></nav>`
    : "";

/** What a phone and a tablet keep under the thumb. Without scripts these are links. */
const thumb = (toc) =>
  `<nav class="foot-bar" aria-label="Guide"><a href="#drawer" data-sheet="left">${icon("menu")}<span>All guides</span></a>${toc.length > 1 ? `<a href="#contents" data-sheet="foot">${icon("list")}<span>On this page</span></a>` : ""}</nav>`;
const sheets = (look) =>
  `<template id="over-sheet"><dialog class="over38" closedby="any"><div class="over38__in"><div class="over38__head"${look}><h2 tabindex="-1"></h2><button class="btn--icon" type="button" aria-label="Close">${icon("x")}</button></div><div class="over38__body"></div></div></dialog></template>`;
const viewer = `<dialog class="h-view" id="view" closedby="any" aria-labelledby="view-title"><div class="h-view__bar"><h2 id="view-title" tabindex="-1">Picture</h2><button class="btn--icon" type="button" data-zoom aria-pressed="false" aria-label="Zoom">${icon("zoom-in")}${icon("zoom-out")}</button><button class="btn--icon" type="button" data-close aria-label="Close">${icon("x")}</button></div><div class="h-view__room" tabindex="0"><img alt="" data-on></div></dialog>`;

/** The last field: the next guide, the app of this group and the guide before. */
function ending({ page, prev, next, app }) {
  const more = [
    app && `<a class="btn btn--main" href="${app.href}">${app.label}</a>`,
    prev &&
      `<a class="btn" rel="prev" href="${prev.path}">${icon("arrow-left")}<span><span class="vh">Previous: </span>${esc(prev.title)}</span></a>`,
  ].filter(Boolean);
  if (!next && !more.length) return "";
  const big = next && poster(next.title, undefined, true);
  return `<nav class="slice end38"${paint(page.group, page.path)} aria-label="More guides">${
    next
      ? `<a class="end38__next" rel="next" href="${next.path}"><small>Next guide</small><b class="big" style="${big.style}">${big.html}</b>${icon("arrow-right")}</a>`
      : ""
  }${more.length ? `<div class="end38__more">${more.join("")}</div>` : ""}</nav>`;
}

export const shell = (inside, app = "") =>
  `<div class="shell site" id="top"${app}>${inside}</div>`;

/** The pages for developers: one quiet line at the foot of the guides. */
const developers = ({ name, pages }, here, rest = "") =>
  `<details class="devs" data-group="${esc(name)}"${pages.some((page) => page.path === here) ? " open" : ""}><summary>For developers</summary>${list(pages, here)}${rest}</details>`;

/** Every guide by role: beside a guide, or in a sheet on a phone. */
function rail(groups, here) {
  const tree = groups
    .map((group) => {
      const { key, name, pages } = group;
      if (key === "development") return developers(group, here);
      return `<section${ROLES[key] ? ` data-app="${ROLES[key][0]}"` : ""} data-group="${esc(name)}"><h2>${ROLES[key] ? mark(ROLES[key][1]) : ""}${esc(name)}</h2>${list(pages, here)}</section>`;
    })
    .join("");
  return `<nav class="rail38" id="drawer" tabindex="-1" aria-label="All guides"><a class="btn back" href="#main">Back to guide</a><div class="rail38__in">${search("found")}<div class="tree" data-guides>${tree}</div><ul class="hits" hidden></ul>${none}</div></nav>`;
}

export function frame({
  page,
  groups,
  names,
  toc,
  prev,
  next,
  app,
  hasShots,
  sign = "",
  article = '<article class="prose">{{slot:body}}</article>',
}) {
  const look = paint(page.group, page.path);
  return shell(
    `${bar(true)}<main id="main" tabindex="-1">${top({
      title: page.title,
      crumb: [
        { title: "Guides", path: "/docs" },
        ...(names.has(page.group) ? [{ title: names.get(page.group) }] : []),
      ],
      look,
      group: page.group,
      after: sign,
    })}<div class="cols cols--guide"><div class="side38" tabindex="-1">${rail(groups, page.path)}${contents(toc)}</div>${article}</div>${ending({ page, prev, next, app })}</main>${foot}${thumb(toc)}${sheets(look)}${hasShots ? viewer : ""}`,
    ROLES[page.group] ? ` data-app="${ROLES[page.group][0]}"` : "",
  );
}

/** The guides' own start: the four roles, then the rest. */
export function start({ page, groups, every }) {
  const roles = groups.filter(({ key }) => ROLES[key]);
  const others = groups.filter(
    ({ key }) => !ROLES[key] && key !== "development",
  );
  const apart = groups.filter(({ key }) => key === "development");
  // The search finds every guide; the list on the page stays short.
  const unlisted = (key, shown) =>
    every
      .find((group) => group.key === key)
      .pages.filter((one) => !shown.includes(one));
  const tucked = (key, shown) => {
    const rest = unlisted(key, shown);
    return rest.length ? `<div hidden>${list(rest)}</div>` : "";
  };
  return shell(
    `${bar(true)}<main id="main" tabindex="-1">${top({ title: page.title, kind: "", look: ' data-paint="accent"', cap: 24, after: search("found") })}<article data-guides id="who-works-where"><div class="roles">${roles
      .map(
        ({ key, name, pages }) =>
          `<section class="slice role"${paint(key)} data-group="${esc(name)}"><h2><span class="mk">${mark(ROLES[key][1])}</span>${esc(name)}</h2>${list(pages)}</section>`,
      )
      .join("")}</div><div class="others">${others
      .map(
        ({ key, name, pages }) =>
          `<section data-group="${esc(name)}"><h2>${esc(name)}</h2>${list(pages)}${tucked(key, pages)}</section>`,
      )
      .join(
        "",
      )}</div>${apart.map((group) => developers(group, "", tucked(group.key, group.pages))).join("")}{{slot:body}}</article><div class="hits38" hidden><ul class="hits"></ul>${beside}</div></main>${foot}`,
  );
}

/** A page beside the guides: the terms, the privacy notice, SharpenBot, the emojis. The words of a
 * long one stand beside the list of its sections, which a phone keeps under the thumb. */
export const plain = ({
  title,
  crumb,
  cap,
  body,
  prose,
  toc = [],
  account,
  after,
}) => {
  const long = toc.length > 1;
  return shell(
    `${bar(false, account)}<main id="main" tabindex="-1">${top({
      title,
      crumb,
      cap,
      look: ' data-paint="accent"',
      kind: `top38--page top38--beside${prose ? " top38--legal" : ""}`,
      after:
        after ??
        `<div class="stamp38" aria-hidden="true">${markSvg("var(--stamp-cut)")}</div>`,
    })}${prose ? `<div class="cols cols--plain"><article class="prose">${whole(body)}</article>${contents(toc, "Back to page")}</div>` : body}</main>${foot}${long ? `<nav class="foot-bar foot-bar--one" aria-label="Page"><a href="#contents" data-sheet="foot">${icon("list")}<span>On this page</span></a></nav>${sheets(' data-paint="accent"')}` : ""}`,
  );
};

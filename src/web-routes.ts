import { accountUrl } from "./accounts/account-page.ts";
import { CODE_SLOTS, type Emblem, type Piece, sign } from "./accounts/art.ts";
import { SIGN_IN_WAIT_SECONDS } from "./accounts/lifetimes.ts";
import {
  DISCORD_METHOD,
  SIGN_IN_METHODS,
  type SignInMethod,
} from "./accounts/methods.ts";
import {
  breakLines,
  clubCloth,
  type Stage,
  stageMarkup,
  stageStyles,
} from "./accounts/pages.ts";
import {
  ADD,
  BACK_TO_ACCOUNT,
  CLOSE,
  CLOSE_AND_RETRY,
  CODE_EXPIRED,
  CODE_LABEL,
  CODE_SENT_AGAIN,
  CODE_SENT_TO,
  CODE_WRONG,
  CONTINUE,
  EMAIL_ALREADY,
  EMAIL_INVALID,
  EMAIL_LABEL,
  EMAIL_LIMITED,
  EMAIL_TAKEN,
  GET_NEW_CODE,
  LINK_CANCEL,
  LINK_ELSEWHERE,
  LINK_EXPIRED,
  LINK_IN_APP,
  LINK_WITH_DISCORD,
  linkContinueTitle,
  linkEmailTitle,
  linkFailedScene,
  linkInAccount,
  linkProviderTitle,
  nextTry,
  OPEN_WHERE_ASKED,
  OUT_OF_DATE_SCENE,
  oldScene,
  PAGE_OUT_OF_DATE,
  PASSWORD_LABEL,
  PASSWORD_WRONG,
  PROVIDER_TAKEN,
  providerNotLinked,
  RELOAD,
  SCENES,
  SEND_AGAIN,
  SEND_CODE,
  SIGN_IN,
  SIGN_IN_AGAIN,
  SIGN_IN_AGAIN_SCENE,
  SIGN_IN_HERE,
  SIGN_IN_OR,
  UNKNOWN_EMAIL_HEADING,
  USE_ANOTHER_EMAIL,
  USE_ANOTHER_WAY,
} from "./copy.ts";
import { productHead } from "./core/app-head.ts";
import {
  APP_DEFAULT_ACCENTS,
  APP_MARK_ACCENTS,
  APP_NAMES,
  type Product,
} from "./core/app-names.ts";
import { markPaths } from "./core/clean-mark.ts";
import {
  DOWNLOADS_URL,
  FDROID_URL,
  PLAY_STORE,
  TESTFLIGHT,
} from "./core/downloads.ts";
import { availableEditions, EDITIONS, editionNames } from "./core/editions.ts";
import { type JerseyHint, jerseyColors } from "./core/jerseys.ts";
import {
  canOpenSignIn,
  nativeClient,
  nativeUpdateHref,
} from "./core/native-client.ts";
import { footLinks, homeLinks, PLACES } from "./core/site-links.ts";
import { chooseJersey, entryApp, plateName } from "./core/sweater.ts";
import {
  type Appearance,
  readWorn,
  type Shown,
  standardThemes,
  THEMES,
  type Theme,
  themeOf,
  themeVariables,
} from "./core/theme.ts";
import type { Env } from "./env.ts";
import { hostMode, hostRole, loginReturnUrl, publicUrl } from "./hosts.ts";
import type { PlayerIdentity } from "./player/registration.ts";
import { type ScenePage, sceneMarkup } from "./scene-page.ts";
import { cleanServerName } from "./server-name.ts";
import { pageLook } from "./shell/look.ts";
import { themeLink, themeSheet } from "./shell/theme-sheet.ts";

const operatorPages = [
  "/",
  "/go",
  "/dashboard",
  "/sync-history",
  "/sessions",
  "/hollows",
  "/requests",
  "/settings",
  "/setup",
  "/profiles",
  "/people",
  "/teams",
  "/games",
  "/players",
  "/suspensions",
  "/league",
  "/rules",
  "/labels",
  "/apps",
];

export function dashboardPage(path: string) {
  return (
    operatorPages.includes(path) ||
    path === "/profile" ||
    /^\/settings\/[a-z]+(?:-[a-z]+)*$/.test(path) ||
    /^\/events\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/teams\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/games\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/league\/seasons\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/apps\/[a-z]+(?:\/[A-Za-z0-9_-]{1,100}){0,3}$/.test(path) ||
    /^\/s\/[0-9A-HJKMNP-TV-Z]{12}$/i.test(path)
  );
}

/** Where sign-in leads when nothing else is asked: the routing rule decides from there. */
export const DEFAULT_RETURN = "/go";
/** The destination opened in one server. `path` is already validated; `guild` is a snowflake and `sig` the proof that a link to it was issued by Sharpen. A label's own server is kept. */
export function withGuild(
  path: string,
  guild: string | undefined,
  sig?: string,
) {
  if (!guild || /^\/s\//i.test(path)) return path;
  const url = new URL(path, "https://sharpen.invalid");
  url.searchParams.set("guild", guild);
  // A signature belongs to the server it was made for, so none survives a change of server.
  if (sig) url.searchParams.set("sig", sig);
  else url.searchParams.delete("sig");
  return url.pathname + url.search;
}
/** The server a destination names, with its signature when it has one. */
export function serverOf(next: string) {
  const params = new URL(next, "https://sharpen.invalid").searchParams;
  const guild = params.get("guild") ?? undefined;
  return { guild, sig: guild ? (params.get("sig") ?? undefined) : undefined };
}
export type ServerBrand = {
  name: string;
  icon: string | null;
  jersey?: JerseyHint;
};
export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// The icon is only ever a same-origin path built from a checked hash.
const SERVER_ICON = /^\/guild-icons\/\d{15,25}\/(?:a_)?[a-f\d]{32}\.png$/;
const entryServer = (server: ServerBrand | undefined, crest = false) => {
  const name = cleanServerName(server?.name);
  if (!server || !name) return "";
  const icon =
    server.icon && SERVER_ICON.test(server.icon)
      ? `<img src="${escapeHtml(server.icon)}" width="20" height="20" alt="">`
      : crest
        ? `<b class="entry-crest" aria-hidden="true">${escapeHtml(Array.from(name)[0]?.toUpperCase() ?? "")}</b>`
        : "";
  return `<div class="entry-server">${icon}<span>${escapeHtml(name)}</span></div>`;
};
type AccessError =
  | "expired"
  | "cancelled"
  | "discord"
  | "setup"
  | "missing"
  /** A rink nobody has a guide for. */
  | "rink"
  /** A guide that is not there. */
  | "guide"
  /** Apple or Google answered a link with an error. */
  | "link";
// Bind the one generated stylesheet to this response. No arbitrary inline
// styles or scripts, and no team data in stylesheet URLs or shared caches.
export const accessStyleNonce = new WeakMap<Response, string>();
const themeCss = (...theme: Parameters<typeof themeVariables>) =>
  Object.entries(themeVariables(...theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(";");

export function shell({
  title,
  actions,
  status = 200,
  origin,
  server,
  theme: shown = "app",
  jerseyHint,
  brand = "auth",
  app = brand,
  onward,
  themeAction,
  themeBack,
  home = false,
  customize = !home,
  stage,
  person,
  identity,
}: {
  /** The app whose colours the page wears. */
  app?: Parameters<typeof pageLook>[0];
  identity?: PlayerIdentity;
  title: string;
  actions: string;
  status?: number;
  origin?: string;
  server?: ServerBrand;
  theme?: Shown;
  jerseyHint?: JerseyHint;
  onward?: string;
  themeAction?: string;
  /** Where Cancel leads without scripts, when this page's own address is not the way back. */
  themeBack?: string;
  /** A page that belongs to Home: Home's mark, no theme, and Home's foot. */
  home?: boolean;
  customize?: boolean;
  stage: Stage;
  /** Whose page this is: their number leads to their account, and their club is named under ours. */
  person?: { name: string; number?: string; club?: string };
  brand?: "auth" | "launcher";
}) {
  const site = (path: string) => (origin ? publicUrl(path, origin) : path);
  const settings = customize;
  // An address that refused something takes no theme; the sign-in page always does.
  const keepTheme =
    themeAction ?? (status === 200 ? undefined : site("/signin"));
  const hint = identity?.jersey ?? jerseyHint;
  const jersey = chooseJersey(hint);
  const team = jersey
    ? { color: jersey.primary, jerseyColors: jerseyColors(hint?.jerseyColors) }
    : undefined;
  const theme = themeOf(shown);
  const { attributes, ground } = pageLook(app, "loud", shown, team ?? null);
  const scheme = attributes["data-scheme"];
  // A handoff that stays on this origin lands on a page without the transition
  // opt-in, and Chrome then throws on the page being left.
  const steps = !(
    onward &&
    origin &&
    new URL(onward, origin).origin === origin
  );
  const nonce = jersey ? crypto.randomUUID() : undefined;
  // A theme is tried on before it is kept.
  const worn = [
    ...new Set<Theme>(
      settings ? [theme, "app", "team", "team-light", "team-dark"] : [theme],
    ),
  ];
  const style = nonce
    ? `<style nonce="${nonce}">.auth{--shackle:var(--auth-mark)}
    @media screen and (forced-colors:none) {
      ${worn.map((mode) => `:root[data-app][data-theme="${mode}"]{${themeCss(app, mode, team)};${mode === "team-light" ? `--auth-mark:${APP_MARK_ACCENTS.auth.ink}` : ""}}`).join("")}
      ${settings && jersey ? `.me-theme{--team:${jersey.secondary};--team-cloth:${jersey.primary}}` : ""}
      ${jersey ? `:root[data-theme="app"] .auth{${clubCloth(jersey)}}` : ""}
    }</style>`
    : "";
  const tabs = productHead(
    brand,
    settings || person
      ? !!origin && hostMode(new URL(origin).hostname) !== "single"
      : undefined,
  );
  const header = `<header class="site-top"><i class="site-top__clock" aria-hidden="true"></i><a class="site-lockup"${home ? " data-home" : ""} href="${site("/")}">${home ? homeMark : stageLock}<span>Sharpen${person?.club ? `<small>${escapeHtml(person.club)}</small>` : ""}</span></a>${settings ? (onward ? waitingThemeButton : themeButton) : ""}${person ? ownPlate(person, site("/signin")) : ""}</header>`;
  const footer = `<footer class="entry-footer">${legalLinks(site, home ? homeLinks : footLinks)}</footer>`;
  const skip = `<a class="skip-link" href="#main">Skip to content</a>`;
  const body = `<body class="access-page auth-page">${skip}
    <div class="auth">${header}
      <main id="main" tabindex="-1">${stageMarkup(stage, person ? "" : entryServer(server, true))}
        <div class="auth-panel" data-step="${stage.step}">${actions}${settings ? themePicker(theme, keepTheme, themeBack) : ""}${settings || person ? SAID : ""}</div></main>
      ${footer}
    </div>`;
  const response = new Response(
    `<!doctype html><html lang="en" ${Object.entries(attributes)
      .map(([name, value]) => `${name}="${value}"`)
      .join(
        " ",
      )}><head><meta charset="utf-8"><meta name="referrer" content="${onward ? "no-referrer" : "same-origin"}">
    ${onward ? `<noscript><meta http-equiv="refresh" content="0;url=${onward}"></noscript><script defer src="/entry/handoff.js"></script>` : ""}
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script src="/text-size.js"></script>
    <meta name="color-scheme" content="${scheme ?? "dark"}">
    <meta name="theme-color" content="${ground}"><title>${title} · Sharpen</title>
    ${tabs}
    <link rel="preload" href="/fonts/archivo-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/access.css">${themeLink(attributes["data-worn"])}${steps ? '<link rel="stylesheet" href="/entry/steps.css">' : ""}${style}${!onward ? `<script defer src="/entry/sign-in.js"></script>${person || settings ? '<script defer src="/entry/theme.js"></script>' : ""}${person ? '<script defer src="/entry/account.js"></script>' : ""}` : ""}</head>
    ${body}</body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
  if (nonce) accessStyleNonce.set(response, nonce);
  return response;
}
/** The foot of every page of this host. */
const legalLinks = (site: (path: string) => string, links = footLinks) =>
  `<nav aria-label="Legal and support">${links(site)
    .map(({ href, label }) => `<a href="${href}">${label}</a>`)
    .join("")}</nav>`;
const login = (next: string) =>
  `${DISCORD_METHOD.start}?next=${encodeURIComponent(next)}`;
const icon = (
  action: "apps" | "profile" | "logout" | "palette" | "close" | "check",
) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><use href="/entry/actions.svg#${action}"/></svg>`;
/** What a page says about something done on it. public/entry/theme.js fills it. */
const SAID = `<p class="me-toast" role="status" hidden>${sign("check")}<span></span></p>`;
/** The shared stylesheet never contains an individual team palette. Here no
 * team will follow, so a team theme takes the color of the app. */
function accessPalettes() {
  const defaults = Object.entries(APP_DEFAULT_ACCENTS).map(([name]) => {
    const app = name as Product;
    const root = `:root[data-app="${app}"]`;
    const teams = (["team", "team-light", "team-dark"] as const).map(
      (mode) =>
        `${root}[data-theme="${mode}"]{${themeCss(app, mode)};${mode === "team-light" ? `--auth-mark:${APP_MARK_ACCENTS.auth.ink}` : ""}}`,
    );
    return teams.join("");
  });
  const cloths = editionNames
    .filter((name) => name !== "pride")
    .map((name) => {
      const { background, primary, ink, accent } = EDITIONS[name];
      return `.look-cloth[data-look="${name}"]{--bg:${background};--c1:${primary};--c2:${ink};--c3:${accent};--c4:${primary}}`;
    });
  return `${stageStyles}@layer tokens {:root{--auth-mark:${APP_MARK_ACCENTS.auth.snow};--home-mark:${APP_MARK_ACCENTS.launcher.snow}}@media screen {${defaults.join("")}${cloths.join("")}}}`;
}
export const accessThemeStyles = accessPalettes();

const ownPlate = (
  { name, number }: { name: string; number?: string },
  account: string,
) =>
  `<a class="auth-me" href="${escapeHtml(account)}" aria-label="${escapeHtml(name)}${number ? `, ${escapeHtml(number)}` : ""}, account">${number ? `<span>${escapeHtml(number)}</span>` : icon("profile")}</a>`;
const themeButton = `<button class="button button--quiet theme-trigger" type="button" aria-label="Theme picker" aria-haspopup="dialog" id="theme-open" commandfor="theme-picker" command="show-modal">${icon("palette")}<span>Theme</span></button>`;
/** It opens once handoff.js can save a choice; until then the page only leaves. */
const waitingThemeButton = themeButton.replace("<button ", "<button hidden ");
/** The lock, drawn in the page so its shackle can take the cloth's colour. */
const barMark = (app: Product) =>
  `<svg viewBox="0 0 16 16" width="30" height="30" aria-hidden="true">${markPaths(app, "currentColor", "currentColor")}</svg>`;
const stageLock = barMark("auth");
const homeMark = barMark("launcher");

/** A special edition's field and two bands, in the colors Home's picker gives it. Attributes, as these
 * pages carry no inline style. */
function editionCloth(value: Theme) {
  if (!(value in EDITIONS) || value === "pride") return "";
  const { background, primary, ink } = EDITIONS[value as keyof typeof EDITIONS];
  return `<svg viewBox="0 0 100 72" preserveAspectRatio="none" aria-hidden="true"><path fill="${background}" d="M0 0H100V72H0z"/><path fill="${primary}" d="M0 55 100 46v9L0 64z"/><path fill="${ink}" d="M0 64 100 55v9L0 73z"/></svg>`;
}

/** The themes as pieces of striped cloth. A script opens them in the panel and tries each one on
 * the page; without it they stand in a dialog and Done keeps the choice. */
function themePicker(theme: Theme, action?: string, back = "") {
  const look = (value: Theme) => {
    const scheme = pageLook("auth", "loud", value).attributes["data-scheme"];
    const sheet = themeSheet(value);
    // A special edition shows its own field, pattern and drawing, as in Home's picker: its sheet
    // dresses whatever carries its name.
    const own = sheet
      ? ` data-special data-worn="${value}" data-worn-scheme="${theme === "team-light" ? "light" : "dark"}"`
      : "";
    return `<label class="look"><input type="radio" name="theme" value="${value}"${scheme ? ` data-scheme="${scheme}"` : ""}${sheet ? ` data-sheet="${sheet}"` : ""}${value === theme ? " checked autofocus" : ""}><span class="look-cloth" data-look="${value}"${own}>${sheet ? `${editionCloth(value)}<i></i>` : "<i></i>".repeat(4)}</span><b>${THEMES[value]}</b></label>`;
  };
  return `<dialog id="theme-picker" class="me-theme" aria-labelledby="theme-title" closedby="any">
    <form class="me-form" method="post"${action ? ` action="${escapeHtml(action)}"` : ""}>
      <h2 id="theme-title">Theme</h2>
      <div role="radiogroup" aria-labelledby="theme-title">
        <div class="looks looks-five">${standardThemes.map(look).join("")}</div>
        <h3>Special editions</h3>
        <div class="looks looks-special">${availableEditions().map(look).join("")}</div>
      </div>
      <div class="me-acts"><button class="button button--secondary" type="button" commandfor="theme-picker" command="close">Cancel</button><a class="button button--secondary" href="${escapeHtml(back)}">Cancel</a><button class="button button--primary" type="submit">Done</button></div>
    </form>
  </dialog>`;
}

/** Sign out on a stage: a sign over its word. */
/** A way on in an error page; a quieter one goes in `moreActs`. */
const sceneLink = (href: string, label: string, extra = "") =>
  `<a class="er__btn${extra}" href="${escapeHtml(href)}">${label}</a>`;
const moreActs = (html: string) =>
  html && `<div class="er__more">${html}</div>`;
const signOutForm = (token?: string) =>
  token
    ? `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${escapeHtml(token)}"><button type="submit">Sign out</button></form>`
    : "";

/** What the bar of the website holds for this reader. */
interface SiteBar {
  signedIn: boolean;
  install: string | undefined;
}
/** The website's own bar, for a page that is drawn here (web/site/home/page.html). It works without a script. */
function siteBar({ signedIn, install }: SiteBar, origin: string) {
  const at = (path: string) => escapeHtml(publicUrl(path, origin));
  const places = (kind: string) =>
    PLACES.map(
      ({ path, label }) =>
        `<a class="${kind}" href="${at(path)}">${escapeHtml(label)}</a>`,
    ).join("");
  const account = (kind: string) =>
    `<a class="${kind}" href="${signedIn ? at("/apps?from=app") : at("/signin")}">${signedIn ? "My apps" : "Sign in"}</a>`;
  const add = install
    ? `<a class="site-bar__add" href="${escapeHtml(install)}">Add to Discord</a>`
    : "";
  return `<header class="site-bar"><div class="site-bar__in"><a class="site-bar__logo" href="${at("/")}"><svg viewBox="0 0 16 16" aria-hidden="true">${markPaths("launcher", "currentColor", "#c9fa3d")}</svg>Sharpen</a><nav class="site-bar__places" aria-label="Places">${places("site-bar__link")}</nav>${account("site-bar__link site-bar__account")}${add}<button class="site-bar__more" type="button" popovertarget="site-menu" aria-label="Menu"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16"/></svg></button></div><nav class="site-menu" id="site-menu" popover aria-label="Menu">${places("site-menu__row")}${account("site-menu__row site-menu__account")}${add}</nav></header>`;
}

/** A page for a failure: public/scenes.css dresses it and public/scenes.js moves it, and it reads without either. */
function scenePage({
  title,
  status,
  theme: shown = "app",
  app,
  brand = "auth",
  origin,
  site,
  ...scene
}: ScenePage & {
  origin: string | undefined;
  title: string;
  status: number;
  theme?: Shown;
  app?: Parameters<typeof pageLook>[0] | null;
  brand?: "auth" | "launcher";
  /** Given for a page of the website: it stands under the website's bar. */
  site?: SiteBar | undefined;
}) {
  const { attributes, ground } = pageLook(app ?? brand, "loud", shown, null);
  return new Response(
    `<!doctype html><html lang="en" ${Object.entries(attributes)
      .map(([name, value]) => `${name}="${value}"`)
      .join(
        " ",
      )}><head><meta charset="utf-8"><meta name="referrer" content="same-origin"><meta name="robots" content="noindex">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script src="/text-size.js"></script>
    <meta name="color-scheme" content="${attributes["data-scheme"] ?? "dark"}">
    <meta name="theme-color" content="${ground}"><title>${escapeHtml(title)} · Sharpen</title>
    ${productHead(brand, undefined)}
    <link rel="preload" href="/fonts/archivo-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/scenes.css">${themeLink(attributes["data-worn"])}<script defer src="/scenes.js"></script></head>
    <body class="er-body${site ? " er-body--site" : ""}">${site && origin ? siteBar(site, origin) : ""}<main>${sceneMarkup(scene)}</main><footer class="er-legal">${legalLinks((path) => (origin ? publicUrl(path, origin) : path))}</footer></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

const signOutAct = (token?: string) =>
  token
    ? `<div class="auth-acts"><form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${escapeHtml(token)}"><button type="submit">${sign("logout")}<span>Sign out</span></button></form></div>`
    : "";
// Each available sign-in method supplies its own action. The surrounding page only arranges them.
const methodAction = (
  method: SignInMethod,
  next: string,
  label?: string,
  sheet?: string,
) =>
  `<a class="${method.button.className}" href="${method.start}?next=${encodeURIComponent(next)}${sheet ? `&amp;sheet=${encodeURIComponent(sheet)}` : ""}">${method.button.mark}${label ?? method.button.text}</a>`;
/** One address, whole: too long for its line, it breaks before the "@". The mark is put in after escaping. */
export const addressLine = (address: string, before = "") =>
  `<p class="auth-said" role="status">${sign("mail")}<span class="address-line">${before ? `<span>${before}</span> ` : ""}<bdi title="${escapeHtml(address)}">${escapeHtml(address).replace(/@(?=[^@]*$)/, "<wbr>@")}</bdi></span></p>`;
/** Google on the left, Apple on the right, whatever the registry's order. */
const PROVIDER_ROW = ["google", "apple"];
const providerButton = (method: SignInMethod, next: string, sheet?: string) =>
  `<a class="${method.button.className}" href="${method.start}?next=${encodeURIComponent(next)}${sheet ? `&amp;sheet=${encodeURIComponent(sheet)}` : ""}" aria-label="${escapeHtml(method.button.text)}">${method.button.mark}<span class="provider-full">${escapeHtml(method.button.text)}</span><span class="provider-short" aria-hidden="true">${escapeHtml(method.label)}</span></a>`;
/** The step after the email field. An error belongs to the step it was answered on. */
export type SignInStep =
  | {
      kind: "email";
      error?: "invalid" | "limited" | "expired" | "tries";
      /** What was typed, so that nobody types it twice. */
      typed?: string;
    }
  | {
      kind: "code";
      address: string;
      /** Asked for once more, whoever the address belongs to. */
      again?: boolean;
      request: string;
      /** "limited" is a refused Send again: the field is not at fault. */
      error?: "wrong" | "limited";
      /** The eight digits that did not work, to put right instead of typing again. */
      code?: string;
    }
  | {
      kind: "password";
      address: string;
      error?: "wrong" | "limited";
    };

// "to" never stands on a line of its own: a long name leaves it with the words before.
function toName(head: string, name: string) {
  const [first, ...rest] = breakLines(`to ${name}?`);
  return first === "to"
    ? [`${head} to`, ...rest]
    : [head, first as string, ...rest];
}

const stepError = (id: string, message: string | undefined) =>
  message
    ? `<p class="field-error" id="${id}" role="alert">${sign("triangle-alert")}<span>${message}</span></p>`
    : "";
const STEP_ERRORS = {
  invalid: EMAIL_INVALID,
  expired: CODE_EXPIRED,
  wrong: CODE_WRONG,
} as const;

/** Every step posts to the auth host's /signin, the one path an installed app's web view allows. */
function emailForm(
  next: string,
  origin: string | undefined,
  step: SignInStep,
  sheet?: string,
) {
  const auth = origin ? publicUrl("/signin", origin) : "/signin";
  const path = sheet ? `/signin?sheet=${encodeURIComponent(sheet)}` : "/signin";
  const action = auth === "/signin" ? path : new URL(path, auth).href;
  const hidden = (name: string, value: string) =>
    `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
  const restart = `/signin?next=${encodeURIComponent(next)}${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`;
  const another = `<a href="${escapeHtml(origin ? publicUrl(restart, origin) : restart)}">${sign("at-sign")}<span>${USE_ANOTHER_EMAIL}</span></a>`;
  const failed = step.error !== undefined;
  const message =
    step.error === undefined
      ? undefined
      : step.error === "limited"
        ? EMAIL_LIMITED
        : step.kind === "password"
          ? PASSWORD_WRONG
          : step.error === "tries"
            ? undefined
            : STEP_ERRORS[step.error];
  const error = (id: string) => stepError(id, message);
  const form = (
    body: string,
    button: string,
    extra: string,
    tone: "primary" | "secondary",
  ) =>
    `<form class="stack sign-in-form" method="post" action="${escapeHtml(action)}" novalidate>${hidden("next", next)}${extra}${body}<button type="submit" class="button button--${tone}">${button}</button></form>`;
  if (step.kind === "code")
    return `<form class="stack sign-in-form" id="sign-in-code-form" method="post" action="${escapeHtml(action)}" novalidate>${hidden("next", next)}${hidden("step", "code")}${hidden("request", step.request)}${hidden("email", step.address)}</form><button type="submit" form="sign-in-code-form" class="button button--primary">${SIGN_IN}</button><div class="auth-acts">${another}<form method="post" action="${escapeHtml(action)}">${hidden("next", next)}${hidden("step", "email")}${hidden("request", step.request)}${hidden("email", step.address)}<button type="submit">${sign("send")}<span>${SEND_AGAIN}</span></button></form></div>`;
  if (step.kind === "password")
    return (
      form(
        `<div class="field">
        <label for="sign-in-password">${PASSWORD_LABEL}</label>
        <input id="sign-in-password" type="password" name="password" autocomplete="current-password" enterkeyhint="go" autofocus required${failed ? ' aria-describedby="sign-in-error" aria-invalid="true"' : ""}>
        ${error("sign-in-error")}
      </div>`,
        SIGN_IN,
        `${hidden("step", "password")}${hidden("username", step.address)}`,
        "primary",
      ) + `<div class="auth-acts">${another}</div>`
    );
  // Only an address that is not one belongs to the field. The others are said above it.
  const field = step.error === undefined || step.error === "invalid";
  return form(
    `${field ? "" : error("sign-in-error")}<div class="field">
        <label for="sign-in-email">${EMAIL_LABEL}</label>
        <input id="sign-in-email" type="email" name="email" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="go"${step.typed ? ` value="${escapeHtml(step.typed.slice(0, 254))}"` : ""}${failed ? ' autofocus aria-describedby="sign-in-error"' : ""}${step.error === "invalid" ? ' aria-invalid="true"' : ""} required>
        ${field ? error("sign-in-error") : ""}
      </div>`,
    step.error === "expired" ? SEND_CODE : CONTINUE,
    hidden("step", "email"),
    "secondary",
  );
}

/** What the stage says at each step. The code's field stands on it, under the words. */
function stepStage(app: ReturnType<typeof entryApp>, step: SignInStep): Stage {
  const emblem = { app: app ?? "auth" } as const;
  if (step.kind === "password")
    return {
      step: "password",
      lines: ["Enter your", "password"],
      emblem,
      below: addressLine(step.address),
    };
  if (step.kind === "code")
    return {
      step: "code",
      lines: ["Enter", "your code"],
      emblem,
      below: `${addressLine(step.address, step.again ? CODE_SENT_AGAIN : CODE_SENT_TO)}<div class="auth-code"${step.code ? ` data-wrong="${escapeHtml(step.code)}"` : ""}><label class="sr-only" for="sign-in-code">${CODE_LABEL}</label>${CODE_SLOTS}<input id="sign-in-code" form="sign-in-code-form" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 \\-]{8,20}" maxlength="20" enterkeyhint="go" spellcheck="false" autofocus required${step.error ? ' aria-describedby="sign-in-error"' : ""}${step.error === "wrong" ? ' aria-invalid="true"' : ""}></div>${stepError("sign-in-error", step.error && (step.error === "wrong" ? CODE_WRONG : EMAIL_LIMITED))}`,
    };
  return {
    step: "signin",
    lines: app ? ["Sign in", `to ${APP_NAMES[app]}`] : ["Sign in"],
    emblem,
  };
}

/** Discord, then Google and Apple side by side, then "or" and the email field. */
function signInActions(
  next: string,
  origin: string | undefined,
  step: SignInStep,
  userAgent: string,
  sheet: string | undefined,
  env: Env | undefined,
) {
  const own = emailForm(next, origin, step, sheet);
  // A code or a password is the one thing on its page; the other ways are one step back.
  if (step.kind !== "email") return own;
  // Discord is how a person is known, so it is always offered; Apple and Google only when set up.
  const offered = SIGN_IN_METHODS.filter(
    (method) => method.id === "discord" || (env && method.ready(env)),
  ).filter((method) => canOpenSignIn(userAgent, method.start));
  const discord = offered
    .filter((method) => method.id === "discord")
    .map((method) => methodAction(method, next, undefined, sheet));
  const row = PROVIDER_ROW.flatMap((id) =>
    offered.filter((method) => method.id === id),
  );
  const providers = row.length
    ? `<div class="provider-row provider-row--${row.length === 1 ? "single" : "pair"}">${row.map((method) => providerButton(method, next, sheet)).join("")}</div>`
    : "";
  const divider =
    discord.length + row.length
      ? `<p class="sign-in-or"><span>${SIGN_IN_OR}</span></p>`
      : "";
  const ways =
    discord.length + row.length
      ? `<div class="auth-ways">${discord.join("")}${providers}</div>`
      : "";
  return `${ways}${divider}${own}`;
}

/** The one sign-in screen for a signed-out person. `next` is already validated. */
export function signInPage(
  next = DEFAULT_RETURN,
  server?: ServerBrand,
  origin?: string,
  theme?: Shown,
  step: SignInStep = { kind: "email" },
  userAgent = "",
  sheet?: string,
  env?: Env,
) {
  const app = entryApp(next);
  const title = app ? `Sign in to ${APP_NAMES[app]}` : "Sign in";
  // After an unsuccessful POST the destination came from the form body.
  const posted =
    step.kind !== "email" || step.error
      ? origin
        ? publicUrl(
            `/signin?next=${encodeURIComponent(next)}${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`,
            origin,
          )
        : undefined
      : undefined;
  // A refused "Send again" keeps the code page: the code already sent still works there.
  // Too many tries has one form. A code tried too often has no wait: a new one is the way on.
  const spent = step.error === "tries";
  if (spent || (step.error === "limited" && step.kind !== "code")) {
    const restart = `/signin?next=${encodeURIComponent(next)}${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`;
    const at = (path: string) => (origin ? publicUrl(path, origin) : path);
    const waits = spent ? "" : " data-wait-for";
    const label = spent ? GET_NEW_CODE : SCENES.limited.action;
    // A typed address is asked for again in one press; a password is not kept.
    const acts =
      step.kind === "email" && step.typed
        ? `<form method="post" action="${escapeHtml(at(sheet ? `/signin?sheet=${encodeURIComponent(sheet)}` : "/signin"))}"><input type="hidden" name="next" value="${escapeHtml(next)}"><input type="hidden" name="step" value="email"><input type="hidden" name="email" value="${escapeHtml(step.typed)}"><button type="submit" class="er__btn"${waits}>${label}</button></form>${moreActs(`<a href="${escapeHtml(at(restart))}">${USE_ANOTHER_EMAIL}</a>`)}`
        : `<a class="er__btn"${waits} href="${escapeHtml(at(restart))}">${label}</a>`;
    return scenePage({
      origin,
      title,
      theme,
      app,
      status: spent ? 400 : 429,
      brand: "auth",
      scene: "limited",
      words: SCENES.limited,
      line: spent ? "" : nextTry(SIGN_IN_WAIT_SECONDS),
      wait: spent ? 0 : SIGN_IN_WAIT_SECONDS,
      acts,
    });
  }
  return shell({
    title,
    theme,
    jerseyHint: server?.jersey,
    app,
    status:
      step.error === "limited"
        ? 429
        : step.error === "wrong"
          ? 401
          : step.error
            ? 400
            : 200,
    stage: stepStage(app, step),
    server,
    actions: signInActions(next, origin, step, userAgent, sheet, env),
    themeAction: posted,
    themeBack: posted,
    origin,
  });
}

const UNKNOWN_EMAIL_LINES = ["This email isn’t", "on a Sharpen", "account"];
/** Two marks with a seam between them. */
const joined = (
  from: Piece,
  to: Piece,
  seam: "open" | "torn" | "sewn" = "open",
): Emblem => ({ from, to, seam });
/** Back to every way to sign in. */
const anotherWay = (next: string, origin?: string) =>
  `<a class="button button--secondary" href="${escapeHtml(origin ? publicUrl(`/signin?next=${encodeURIComponent(next)}`, origin) : `/signin?next=${encodeURIComponent(next)}`)}">${USE_ANOTHER_WAY}</a>`;

/** The pages a mailed link opens on the auth host. Nothing here loads from another origin or sends a referrer. */
export type EmailLinkPage =
  | { kind: "continue"; token: string; next: string }
  | { kind: "in-app" }
  | { kind: "elsewhere"; next: string }
  | { kind: "expired" }
  /** A link step of the account that can no longer be taken. */
  | { kind: "sign-in-again" }
  | { kind: "not-linked" }
  /** A step the server no longer takes. An app's sheet has nowhere to go on to. */
  | {
      kind: "out-of-date";
      status: 400 | 403;
      next?: string;
      email?: string;
      sheet?: boolean;
      /** Ends an app's sheet, while its sign-in is still the one that waits. */
      close?: string;
    };
export function emailLinkPage(
  page: EmailLinkPage,
  origin: string,
  appearance?: Appearance,
) {
  const again = (label = SIGN_IN, next?: string) =>
    `<a class="button button--primary" href="${escapeHtml(publicUrl(`/signin${next ? `?next=${encodeURIComponent(next)}` : ""}`, origin))}">${label}</a>`;
  const app = page.kind === "continue" ? entryApp(page.next) : null;
  const inApp = { app: app ?? "auth" } as const;
  const { heading, lines, emblem } = {
    continue: {
      heading: app ? linkContinueTitle(APP_NAMES[app]) : SIGN_IN,
      lines: app ? ["Sign in", `to ${APP_NAMES[app]}`] : [SIGN_IN],
      emblem: inApp,
    },
    "in-app": {
      heading: LINK_IN_APP,
      lines: ["Enter the code", "in the app"],
      emblem: { sign: "smartphone" },
    },
    elsewhere: {
      heading: LINK_ELSEWHERE,
      lines: ["Enter the code", "on the device", "you started on"],
      emblem: { sign: "mail" },
    },
    expired: {
      heading: LINK_EXPIRED,
      lines: ["This link", "has expired"],
      emblem: "clock",
    },
    "sign-in-again": {
      heading: SIGN_IN_AGAIN,
      lines: ["Sign in", "again"],
      emblem: { sign: "key-round" },
    },
    "not-linked": {
      heading: UNKNOWN_EMAIL_HEADING,
      lines: UNKNOWN_EMAIL_LINES,
      emblem: { sign: "mail" },
    },
    "out-of-date": {
      heading: PAGE_OUT_OF_DATE,
      lines: ["This page is", "out of date"],
      emblem: { sign: "clock" },
    },
  }[page.kind] as { heading: string; lines: string[]; emblem: Emblem };
  const signIn = publicUrl("/signin", origin);
  if (
    page.kind === "expired" ||
    page.kind === "sign-in-again" ||
    page.kind === "out-of-date"
  ) {
    const { scene, words } = {
      expired: { scene: "expired", words: SCENES.expired },
      "sign-in-again": { scene: "again", words: SIGN_IN_AGAIN_SCENE },
      "out-of-date": { scene: "old", words: OUT_OF_DATE_SCENE },
    }[page.kind] as Pick<ScenePage, "scene" | "words">;
    const next = page.kind === "out-of-date" ? page.next : undefined;
    const again = (label: string) =>
      sceneLink(
        publicUrl(
          `/signin${next ? `?next=${encodeURIComponent(next)}` : ""}`,
          origin,
        ),
        label,
      );
    // An app's sheet has nowhere to go on to, and goes back to the app.
    const acts =
      page.kind !== "out-of-date"
        ? again(words.action)
        : page.sheet
          ? page.close
            ? sceneLink(page.close, CLOSE)
            : ""
          : page.email
            ? // The typed address goes along, so one press asks for its code.
              `<form method="post" action="${escapeHtml(signIn)}"><input type="hidden" name="next" value="${escapeHtml(page.next ?? DEFAULT_RETURN)}"><input type="hidden" name="step" value="email"><input type="hidden" name="email" value="${escapeHtml(page.email)}"><button type="submit" class="er__btn">${CONTINUE}</button></form>`
            : again(RELOAD);
    return scenePage({
      origin,
      title: heading,
      ...appearance,
      status: page.kind === "out-of-date" ? page.status : 400,
      brand: "auth",
      scene,
      words,
      line:
        page.kind !== "out-of-date"
          ? undefined
          : page.sheet
            ? page.close
              ? undefined
              : CLOSE_AND_RETRY
            : page.email,
      acts,
    });
  }
  const linkAction =
    signIn === "/signin" ? "/auth/email" : new URL("/auth/email", signIn).href;
  const actions =
    page.kind === "continue"
      ? `<form method="post" action="${escapeHtml(linkAction)}"><input type="hidden" name="token" value="${escapeHtml(page.token)}"><button type="submit" class="button button--primary">${CONTINUE}</button></form>`
      : page.kind === "elsewhere"
        ? again(SIGN_IN, page.next)
        : page.kind === "in-app"
          ? again(SIGN_IN_HERE)
          : page.kind === "not-linked"
            ? `<p class="auth-why">${OPEN_WHERE_ASKED}</p>${again(USE_ANOTHER_WAY)}`
            : "";
  return shell({
    title: heading,
    ...appearance,
    themeAction: signIn,
    app: app ?? undefined,
    stage: { step: "say", lines, emblem },
    actions,
    origin,
  });
}
const authAction = (path: string, origin: string) => {
  const signIn = publicUrl("/signin", origin);
  return signIn === "/signin" ? path : new URL(path, signIn).href;
};

/** The page a not-linked email's link opens in the browser that asked: the one way on is Discord. */
export function unknownEmailPage(
  token: string,
  next: string,
  origin: string,
  appearance?: Appearance,
) {
  return shell({
    title: UNKNOWN_EMAIL_HEADING,
    ...appearance,
    app: entryApp(next) ?? undefined,
    stage: {
      step: "say",
      lines: UNKNOWN_EMAIL_LINES,
      emblem: joined("mail", "discord"),
    },
    themeAction: publicUrl("/signin", origin),
    actions: `<form method="post" action="${escapeHtml(authAction("/auth/email/attach", origin))}"><input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit" class="${DISCORD_METHOD.button.className}">${DISCORD_METHOD.button.mark}${LINK_WITH_DISCORD}</button></form>${anotherWay(next, origin)}`,
    origin,
  });
}

/** The page after an Apple or Google sign-in no account holds: the one way on is Discord. */
export function unknownProviderPage(
  label: string,
  next: string,
  origin: string,
  appearance?: Appearance,
  sheet?: string,
) {
  const title = providerNotLinked(label);
  const from =
    SIGN_IN_METHODS.find((method) => method.label === label)?.id ?? "auth";
  const interactive = `/auth/discord?interactive=1&next=${encodeURIComponent(next)}`;
  return shell({
    title: escapeHtml(title),
    ...appearance,
    app: entryApp(next) ?? undefined,
    stage: {
      step: sheet ? "say" : "link",
      lines: [`This ${label}`, "account isn’t", "linked yet"],
      emblem: joined(from, "discord"),
    },
    themeAction: publicUrl("/signin", origin),
    actions: sheet
      ? `<p class="me-why">${escapeHtml(linkInAccount(label))}</p>${methodAction(DISCORD_METHOD, next, undefined, sheet)}<a class="button button--secondary" href="${escapeHtml(publicUrl(`/signin?next=${encodeURIComponent(next)}&sheet=${encodeURIComponent(sheet)}`, origin))}">${USE_ANOTHER_WAY}</a>`
      : `<a class="${DISCORD_METHOD.button.className}" href="${escapeHtml(authAction(interactive, origin))}">${DISCORD_METHOD.button.mark}${LINK_WITH_DISCORD}</a>${anotherWay(next, origin)}`,
    origin,
  });
}

/** After Discord: the signed-in person decides whether this joins their account. */
function confirmPage(
  title: string,
  stage: Pick<Stage, "lines" | "emblem" | "below">,
  label: string,
  csrf: string,
  next: string,
  origin: string,
  appearance?: Appearance,
) {
  return shell({
    title: escapeHtml(title),
    ...appearance,
    app: entryApp(next) ?? undefined,
    stage: { step: "say", ...stage },
    actions: `<form class="stack" method="post" action="${escapeHtml(authAction("/auth/link", origin))}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button type="submit" name="choice" value="link" class="button button--primary">${label}</button><button type="submit" name="choice" value="cancel" class="button button--secondary">${LINK_CANCEL}</button></form>`,
    themeAction: publicUrl("/signin", origin),
    origin,
  });
}

/** After Discord: the signed-in person decides whether the address joins this account. */
export function linkConfirmPage(
  address: string,
  name: string,
  csrf: string,
  next: string,
  origin: string,
  appearance?: Appearance,
) {
  return confirmPage(
    linkEmailTitle(address, name),
    {
      lines: toName("Add this email", name),
      emblem: joined("mail", "auth"),
      below: addressLine(address),
    },
    ADD,
    csrf,
    next,
    origin,
    appearance,
  );
}

/** After Discord: the signed-in person decides whether their Apple or Google account joins this account. */
export function linkProviderPage(
  label: string,
  name: string,
  csrf: string,
  next: string,
  origin: string,
  appearance?: Appearance,
) {
  return confirmPage(
    linkProviderTitle(label, name),
    {
      lines: toName(`Add ${label}`, name),
      emblem: joined(
        SIGN_IN_METHODS.find((method) => method.label === label)?.id ?? "auth",
        "auth",
      ),
    },
    ADD,
    csrf,
    next,
    origin,
    appearance,
  );
}

/** A link that ended in a refusal: a heading and the one way on. */
export function linkNoticePage(
  title: string,
  next: string,
  origin: string,
  status: number,
  appearance?: Appearance,
  /** Which sign-in was refused, and where an app's sheet is closed from. */
  at: { method?: Piece; close?: string } = {},
) {
  const email = title === EMAIL_TAKEN || title === EMAIL_ALREADY;
  const taken = title === EMAIL_TAKEN || title === PROVIDER_TAKEN;
  const lines = taken
    ? [email ? "This email is" : "This sign-in is", "on another", "account"]
    : ["Your account", "already has", email ? "an email" : "this sign-in"];
  return shell({
    title: escapeHtml(title),
    ...appearance,
    status,
    app: entryApp(next) ?? undefined,
    stage: {
      step: "say",
      lines,
      emblem: joined(
        email ? "mail" : (at.method ?? "auth"),
        taken ? "user-round" : "auth",
        "sewn",
      ),
    },
    actions: `<a class="button button--primary" href="${escapeHtml(at.close ?? accountUrl(origin))}">${at.close ? CLOSE : BACK_TO_ACCOUNT}</a>`,
    origin,
  });
}
/** The person's own name and number, sewn on while the next page opens. */
export function handoffPage(
  identity: PlayerIdentity,
  next: string,
  origin: string,
  theme?: Shown,
) {
  const app = entryApp(next);
  const onward = escapeHtml(loginReturnUrl(next, origin));
  return shell({
    title: "Signed in",
    app,
    origin,
    theme,
    identity,
    onward,
    themeAction: publicUrl("/signin", origin),
    stage: {
      step: "handoff",
      lines: [],
      emblem: identity.number
        ? { name: plateName(identity.name), number: identity.number }
        : {
            guest: identity.name.toLocaleUpperCase("en-US"),
            opens: app ?? "auth",
          },
    },
    actions: `<h1 class="auth-opening"><span class="sr-only">Signed in as <bdi>${escapeHtml(identity.name)}</bdi>${identity.number ? `, #${escapeHtml(identity.number)}` : ""}. </span>Opening ${app ? APP_NAMES[app] : "my apps"}</h1><a class="button button--primary" id="continue" href="${onward}" rel="noreferrer">Continue</a>`,
  });
}

export { signedInPage } from "./accounts/account-page.ts";

// The public site and app hosts also use these two error pages.
const errorBrand = (origin?: string) =>
  origin && hostRole(new URL(origin).hostname) === "auth" ? "auth" : "launcher";

/** An app's own first page, named as its menu does (web/onward.tsx). */
const APP_STARTS: Partial<Record<string, string>> = {
  player: "Next",
  gameday: "Next",
  sharpening: "Next",
  dashboard: "This week",
};

/** Where somebody lost on a host goes first: the front of that host. Inside
 * Stride or Rally it is that app's own start, whatever host the page is on. */
function lostWays(origin = "", rink = false, guide = false, userAgent = "") {
  const role = origin ? hostRole(new URL(origin).hostname) : "apex";
  const at = (path: string) => (origin ? publicUrl(path, origin) : path);
  const home = { href: at("/"), label: "Home" };
  const apps = { href: at("/apps"), label: SCENES.missing.action };
  if (guide || role === "docs")
    return [{ href: at("/docs"), label: "All guides" }, home] as const;
  if (rink || role === "rinks")
    return [{ href: at("/rinks"), label: "All rinks" }, home] as const;
  const product = nativeClient(userAgent)?.product;
  if (product) {
    const own = product === APP_NAMES.player ? "player" : "gameday";
    return [
      { href: at(`/apps/${own}`), label: APP_STARTS[own] as string },
      apps,
    ] as const;
  }
  if (role === "apex") return [home, apps] as const;
  const app = role === "admin" ? "dashboard" : role;
  if (app && Object.hasOwn(APP_NAMES, app))
    return [
      {
        href: `${origin}/`,
        label: APP_STARTS[app] ?? APP_NAMES[app as keyof typeof APP_NAMES],
      },
      apps,
    ] as const;
  return [apps, home] as const;
}
/** The website, the guides and the rinks in a browser. An app's lost page keeps its own frame. */
const onSite = (kind: AccessError, origin?: string, userAgent = "") =>
  origin !== undefined &&
  !nativeClient(userAgent) &&
  (kind !== "missing" ||
    ["apex", "docs", "rinks"].includes(
      hostRole(new URL(origin).hostname) ?? "",
    ));
const lostAct = ({ href, label }: { href: string; label: string }) =>
  `<a href="${escapeHtml(href)}">${label}</a>`;

/** An empty address asks for this same page again. */
const againAction = (href = "") =>
  `<a class="button button--primary" href="${escapeHtml(href)}">${sign("refresh-cw", "")}Try again</a>`;

/** The page for a failure nobody planned for. */
export function errorPage(origin?: string, appearance?: Appearance) {
  return scenePage({
    origin,
    title: "Something went wrong",
    ...appearance,
    status: 500,
    brand: errorBrand(origin),
    scene: "down",
    words: SCENES.down,
    // An empty address asks for this same page again.
    acts:
      sceneLink("", SCENES.down.action) +
      moreActs(lostAct(lostWays(origin)[0])),
  });
}
export function accessError(
  kind: AccessError,
  status: number,
  next = DEFAULT_RETURN,
  signOutToken?: string,
  origin?: string,
  appearance?: Appearance,
  methodId?: string,
  userAgent?: string,
  install?: string,
) {
  // The way that was being signed in with, so that it is the one named and offered again.
  const method =
    SIGN_IN_METHODS.find((each) => each.id === methodId) ?? DISCORD_METHOD;
  if (
    kind === "missing" ||
    kind === "rink" ||
    kind === "guide" ||
    kind === "expired" ||
    kind === "link"
  ) {
    const lost = kind === "missing" || kind === "rink" || kind === "guide";
    const { scene, words } = {
      missing: { scene: "missing", words: SCENES.missing },
      rink: {
        scene: "missing",
        words: { ...SCENES.missing, title: ["Rink not", "found"] },
      },
      guide: { scene: "missing", words: SCENES.missing },
      expired: { scene: "again", words: SIGN_IN_AGAIN_SCENE },
      link: { scene: "link", words: linkFailedScene(method.label) },
    }[kind] as Pick<ScenePage, "scene" | "words">;
    const [front, other] = lostWays(
      origin,
      kind === "rink",
      kind === "guide",
      userAgent,
    );
    const again = `/signin?next=${encodeURIComponent(next)}`;
    return scenePage({
      origin,
      title: words.title.join(" "),
      ...appearance,
      status,
      brand: lost ? errorBrand(origin) : "auth",
      site:
        lost && onSite(kind, origin, userAgent)
          ? { signedIn: Boolean(signOutToken), install }
          : undefined,
      app: entryApp(next),
      scene,
      words,
      acts:
        (lost
          ? sceneLink(front.href, front.label)
          : sceneLink(
              kind === "link"
                ? origin
                  ? accountUrl(origin)
                  : "/signin"
                : origin
                  ? publicUrl(again, origin)
                  : again,
              words.action,
            )) +
        moreActs((lost ? lostAct(other) : "") + signOutForm(signOutToken)),
    });
  }
  const title = {
    cancelled: `${method.label} sign-in cancelled`,
    discord: `${method.label} sign-in failed`,
    setup: "Sign-in unavailable",
  }[kind];
  const action =
    kind === "setup"
      ? againAction(login(next))
      : methodAction(method, next, "Try again");
  return shell({
    title,
    ...appearance,
    status,
    brand: "auth",
    app: entryApp(next),
    stage:
      kind === "setup"
        ? {
            step: "say",
            lines: ["Sign-in", "unavailable"],
            emblem: { app: "auth", state: "loose" },
          }
        : {
            step: "say",
            lines: [
              `${method.label} sign-in`,
              kind === "cancelled" ? "cancelled" : "failed",
            ],
            emblem: joined(
              method.id,
              "auth",
              kind === "cancelled" ? "open" : "torn",
            ),
          },
    actions:
      action +
      (kind === "setup" ? "" : anotherWay(next, origin)) +
      signOutAct(signOutToken),
    origin,
  });
}

const BARE = {
  session: {
    lines: ["Check your", "sign-in"],
    emblem: { sign: "key-round" },
    way: "Try again",
    icon: "refresh-cw",
    href: "/",
  },
  signout: {
    lines: ["Couldn’t", "sign out"],
    emblem: { sign: "logout" },
    way: "Try again",
    icon: "refresh-cw",
    href: "/",
  },
} satisfies Record<
  string,
  { lines: string[]; emblem: Emblem; way: string; icon: string; href: string }
>;

/** Where this copy of an app gets its newer one. */
export function updateHref(request: Request, app: "player" | "gameday") {
  const userAgent = request.headers.get("User-Agent") ?? "";
  const client = nativeClient(userAgent);
  const { origin } = new URL(request.url);
  // TestFlight hands out the iOS builds until the apps are in the App Store.
  return client?.platform === "iOS"
    ? TESTFLIGHT[app]
    : client?.channel === "play"
      ? PLAY_STORE[app]
      : client?.channel === "fdroid"
        ? FDROID_URL
        : (nativeUpdateHref(app, { origin }, userAgent) ?? DOWNLOADS_URL);
}

/** The page an app that is too old gets on its own address. It works without a script. */
export function updatePage(
  request: Request,
  app: "player" | "gameday",
  account?: string,
) {
  const name = APP_NAMES[app];
  const href = updateHref(request, app);
  const words = oldScene(name);
  return scenePage({
    origin: new URL(request.url).origin,
    title: `Update ${name}`,
    status: 426,
    theme: readWorn(request),
    app,
    scene: "old",
    words,
    acts:
      sceneLink(href, escapeHtml(words.action)) +
      moreActs(
        (account ? `<a href="${escapeHtml(account)}">Sign out</a> ` : "") +
          '<a href="mailto:support@sharpen.here">support@sharpen.here</a>',
      ),
  });
}

/** A refusal that answers a form or an app's sheet: a whole page with one way on.
 * `token` is the sign-out's own, so that trying again posts it once more. */
export function barePage(
  kind: keyof typeof BARE | "stale",
  status: number,
  origin: string,
  token?: string,
  appearance?: Appearance,
) {
  if (kind === "stale")
    return scenePage({
      origin,
      title: PAGE_OUT_OF_DATE,
      ...appearance,
      status,
      scene: "old",
      words: OUT_OF_DATE_SCENE,
      acts: sceneLink(publicUrl("/", origin), RELOAD),
    });
  const { lines, emblem, way, icon, href } = BARE[kind];
  const label = `${sign(icon, "")}${way}`;
  return shell({
    title: lines.join(" "),
    ...appearance,
    status,
    stage: { step: "say", lines, emblem },
    actions: token
      ? `<form class="stack" method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${escapeHtml(token)}"><button type="submit" class="button button--primary">${label}</button></form>`
      : `<a class="button button--primary" href="${escapeHtml(publicUrl(href, origin))}">${label}</a>`,
    origin,
  });
}

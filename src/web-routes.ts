import { ACCESS_ERRORS, REPORT_LABEL } from "./copy.ts";
import { DELETE_ACCOUNT, productHead, REPORT_ABUSE } from "./core/app-head.ts";
import {
  APP_DEFAULT_ACCENTS,
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_THEME,
  interfaceMarkPath,
} from "./core/app-names.ts";
import {
  entryApp,
  SWEATER,
  type SweaterProps,
  sweaterFor,
} from "./core/sweater.ts";
import { palette, THEMES, type Theme, themeColor } from "./core/theme.ts";
import { hostMode, hostRole, loginReturnUrl, publicUrl } from "./hosts.ts";
import type { PlayerIdentity } from "./player/registration.ts";
import { avatarUrl } from "./protocol.ts";
import { cleanServerName } from "./server-name.ts";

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
  "/teams",
  "/games",
  "/players",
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
export type ServerBrand = { name: string; icon: string | null };
export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// The icon is only ever a same-origin path built from a checked hash.
const SERVER_ICON = /^\/guild-icons\/\d{15,25}\/(?:a_)?[a-f\d]{32}\.png$/;
const entryServer = (server: ServerBrand | undefined) => {
  const name = cleanServerName(server?.name);
  if (!server || !name) return "";
  const icon =
    server.icon && SERVER_ICON.test(server.icon)
      ? `<img src="${escapeHtml(server.icon)}" width="20" height="20" alt="">`
      : "";
  return `<div class="entry-server">${icon}<span>${escapeHtml(name)}</span></div>`;
};
type AccessError = "expired" | "cancelled" | "discord" | "setup" | "missing";
function sweaterFace(art: ReturnType<typeof sweaterFor>) {
  const detail =
    art.side === "front"
      ? `<image href="${art.mark}" x="160" y="219" width="128" height="128"/>`
      : `<text x="224" y="193" clip-path="url(#cut)"${art.width ? ` textLength="${art.width}"` : ""} lengthAdjust="spacingAndGlyphs">${escapeHtml(art.label)}</text>${art.digits.map(({ x, href }) => `<use href="${href}" x="${x}" y="218"/>`).join("")}`;
  return `<g class="sweater-${art.side}"><use href="${SWEATER}#${art.side}"/>
    <g class="sweater-stitches">${detail}</g></g>`;
}
/** Keep the hanger, sleeves and destination trim in place while the collar and stitching change sides. */
function sweater(props: SweaterProps, turning: boolean) {
  const art = sweaterFor(props);
  return `<div class="sweater-rack${turning ? " sweater-turn" : ""}"><svg class="sweater" data-kit="${art.kit}" viewBox="0 0 448 480" aria-hidden="true">
    <defs>
      <clipPath id="cut"><use href="${SWEATER}#fabric"/></clipPath>
    </defs>
    <use href="${SWEATER}#body"/>
    <use class="sweater-body" href="${SWEATER}#fabric"/>
    <g clip-path="url(#cut)"><use href="${SWEATER}#panels"/></g>
    ${turning ? sweaterFace(sweaterFor({ app: props.app })) : ""}
    ${sweaterFace(art)}
  </svg>${turning ? `<svg class="sweater sweater-edge" viewBox="0 0 448 480" aria-hidden="true"><use href="${SWEATER}#edge"/></svg>` : ""}</div>`;
}

export function shell({
  title,
  actions,
  status = 200,
  heading = `<h1>${title}</h1>`,
  origin,
  server,
  theme = "app",
  brand = "auth",
  app = brand,
  onward,
  themeAction,
  customize = true,
  ...art
}: SweaterProps & {
  title: string;
  actions: string;
  status?: number;
  heading?: string;
  origin?: string;
  server?: ServerBrand;
  theme?: Theme;
  onward?: string;
  themeAction?: string;
  customize?: boolean;
  brand?: "auth" | "launcher";
}) {
  const site = (path: string) => (origin ? publicUrl(path, origin) : path);
  const settings = customize && !onward && status === 200;
  const name =
    brand === "auth"
      ? 'Sharpen <span class="entry-auth">Auth</span>'
      : "Sharpen";
  const header = `<header class="site-top"><a class="site-lockup" href="${site("/")}"><img src="${interfaceMarkPath(brand, "snow")}" alt="" width="30" height="30"><span>${name}</span></a>${entryServer(server)}${settings ? themeButton : ""}</header>`;
  const footer = `<footer class="entry-footer"><nav aria-label="Legal and support"><a href="${site("/docs")}">Guides</a><a href="${site("/terms")}">Terms</a><a href="${site("/privacy")}">Privacy</a><a href="mailto:support@sharpen.here">support@sharpen.here</a></nav></footer>`;
  return new Response(
    `<!doctype html><html lang="en" data-product="${app}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="referrer" content="${onward ? "no-referrer" : "same-origin"}">
    ${onward ? `<noscript><meta http-equiv="refresh" content="0;url=${onward}"></noscript><script defer src="/entry/handoff.js"></script>` : ""}
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="color-scheme" content="dark">
    <meta name="theme-color" content="${APP_THEME}"><title>${title} · Sharpen</title>
    ${productHead(brand, settings ? !!origin && hostMode(new URL(origin).hostname) !== "single" : undefined)}
    <link rel="preload" href="/fonts/archivo-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/access.css"></head>
    <body class="access-page"><a class="skip-link" href="#main">Skip to content</a>
    <div class="access-surface">
      <div class="wardrobe">${header}${sweater({ app, ...art }, Boolean(onward))}</div>
      <div class="entry-content">
        <main id="main" class="entry-body" tabindex="-1">${heading}<div class="access-actions">${actions}</div></main>
        ${footer}
      </div>
    </div>${settings ? themePicker(theme, themeAction) : ""}</body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}
const login = (next: string) =>
  `/auth/discord?next=${encodeURIComponent(next)}`;
const icon = (
  action: "apps" | "profile" | "logout" | "palette" | "close" | "check",
) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><use href="/entry/actions.svg#${action}"/></svg>`;
/** Every account page gets the same cacheable CSS, without inline styles
 * or a private palette. Team color follows the app until a roster loads. */
function accessPalettes() {
  function colors(fill: string) {
    return Object.entries(palette(fill))
      .map(([name, value]) => `--palette${name.slice(1)}:${value}`)
      .join(";");
  }
  const swatch = (fill: string) =>
    `--swatch:${fill};--swatch-edge:${palette(fill)["--primary-edge"]}`;
  const defaults = Object.entries(APP_DEFAULT_ACCENTS).map(
    ([app, fill]) =>
      `:root[data-product="${app}"]{${swatch(fill)};${colors(fill)}}`,
  );
  const overrides = (["lime", "teal"] as const).map((choice) => {
    const fill = themeColor("launcher", choice);
    return `:root[data-product][data-theme="${choice}"]{${colors(fill)}}
      #theme-picker [value="${choice}"]{${swatch(fill)}}`;
  });
  return `@layer tokens {:root{--auth-mark:${APP_MARK_ACCENTS.auth.snow}}@media screen {${defaults.join("")}${overrides.join("")}}}`;
}
export const accessThemeStyles = accessPalettes();

const themeButton = `<button class="button button--quiet theme-trigger" type="button" aria-label="Theme picker" aria-haspopup="dialog" id="theme-open" commandfor="theme-picker" command="show-modal">${icon("palette")}<span>Theme</span></button>`;

/** Each button is a complete form submission. Closing a native dialog
 * leaves form controls intact, so there must be no unsaved radio draft. */
function themePicker(choice: Theme, action?: string) {
  const options = Object.entries(THEMES).map(([value, label]) => {
    const selected = value === choice;
    return `<button type="submit" class="theme-option" name="theme" value="${value}" aria-pressed="${selected}"${selected ? " autofocus" : ""}><span class="theme-swatch"></span>${label}${selected ? icon("check") : ""}</button>`;
  });
  return `<dialog id="theme-picker" class="choice-dialog" aria-labelledby="theme-title" closedby="any">
    <header class="choice-heading"><h2 id="theme-title">Theme picker</h2>
    <button class="button button--quiet icon-button" aria-label="Close" type="button" commandfor="theme-picker" command="close">${icon("close")}</button></header>
    <form class="theme-form" method="post"${action ? ` action="${escapeHtml(action)}"` : ""}>${options.join("")}</form>
  </dialog>`;
}

const signOut = (token?: string) =>
  token
    ? `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${escapeHtml(token)}"><button class="button button--quiet" type="submit">${icon("logout")}Sign out</button></form>`
    : "";
/** Discord's logo, for the one button that starts Discord sign-in. */
const DISCORD_MARK =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>';
// Each available sign-in method supplies its own action. The surrounding page only arranges them.
const discordAction = (next: string, label = "Continue with Discord") =>
  `<a class="button button--discord" href="${login(next)}">${DISCORD_MARK}${label}</a>`;
function demoAccount(
  next: string,
  origin: string | undefined,
  error: "error" | "limited" | false,
) {
  // The Auth host's public landing page is /. Post credentials only to
  // its explicit sign-in endpoint, independent of the return destination.
  const auth = origin ? publicUrl("/signin", origin) : "/signin";
  const action = auth === "/signin" ? auth : new URL("/signin", auth).href;
  return `<details class="demo-account"${error ? " open" : ""}>
    <summary id="demo-account"${error ? ' aria-describedby="demo-error" autofocus' : ""}>Demo account</summary>
    <form class="stack" method="post" action="${escapeHtml(action)}" aria-labelledby="demo-account">
      <input type="hidden" name="next" value="${escapeHtml(next)}">
      ${error ? `<p class="field-error" id="demo-error" role="alert">${error === "limited" ? ACCESS_ERRORS.limited : "Incorrect email or password."}</p>` : ""}
      <div class="field">
        <label for="demo-email">Demo email</label>
        <input id="demo-email" type="email" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="next" required>
      </div>
      <div class="field">
        <label for="demo-password">Demo password</label>
        <input id="demo-password" type="password" name="password" autocomplete="current-password" enterkeyhint="go" required>
      </div>
      <button type="submit" class="button button--secondary">Sign in</button>
    </form>
  </details>`;
}

/** The one sign-in screen for a signed-out person. `next` is already validated. */
export function signInPage(
  next = DEFAULT_RETURN,
  server?: ServerBrand,
  origin?: string,
  theme?: Theme,
  demo: boolean | "error" | "limited" = false,
) {
  const app = entryApp(next);
  const available = demo && (app === "player" || app === "gameday");
  const title = app ? `Sign in to ${APP_NAMES[app]}` : "Sign in";
  return shell({
    title,
    theme,
    app,
    heading: `<h1>${app ? `Sign in to <span>${APP_NAMES[app]}</span>` : title}</h1>${entryServer(server)}`,
    actions:
      discordAction(next) +
      (available
        ? demoAccount(next, origin, demo === true ? false : demo)
        : ""),
    // After an unsuccessful POST the destination came from the form body.
    themeAction:
      available && typeof demo === "string" && origin
        ? publicUrl(`/signin?next=${encodeURIComponent(next)}`, origin)
        : undefined,
    origin,
  });
}
/** Only a verified number gets a turn. The destination’s original dark sweater keeps its trim. */
export function handoffPage(
  identity: PlayerIdentity,
  next: string,
  origin: string,
  theme?: Theme,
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
    heading: `<div class="entry-person handoff-person"><h1><bdi>${escapeHtml(identity.name)}</bdi> <span class="entry-number">#${escapeHtml(identity.number)}</span></h1></div>`,
    actions: `<a class="button button--primary" id="continue" href="${onward}" rel="noreferrer">Continue to ${app ? APP_NAMES[app] : "my apps"}</a>`,
  });
}

/** The auth host's account page links back to the person's app list. */
export function signedInPage(
  session: {
    id: string;
    name: string;
    avatar?: string;
    csrf: string;
  },
  origin: string,
  account?: { identity?: PlayerIdentity; guild?: string; server?: ServerBrand },
  theme?: Theme,
) {
  const { identity, guild, server } = account ?? {};
  const name = escapeHtml(identity?.name || session.name);
  const jersey = identity?.number
    ? ` <span class="entry-number">#${escapeHtml(identity.number)}</span>`
    : "";
  const avatar = identity
    ? ""
    : `<img class="entry-avatar" src="${escapeHtml(avatarUrl(session.id, session.avatar))}" width="44" height="44" alt="">`;
  const scoped = (path: string) =>
    escapeHtml(publicUrl(withGuild(path, guild), origin));
  const profile = guild
    ? `<a class="button button--secondary" href="${scoped("/apps/player/profile")}">${icon("profile")}My profile</a>`
    : "";
  return shell({
    title: `Signed in as ${name}`,
    theme,
    heading: `<div class="entry-person">${avatar}<h1>${name}${jersey}</h1></div>`,
    actions: `<a class="button button--primary" href="${scoped("/apps?from=app")}">${icon("apps")}Open my apps</a>${profile}
      <a class="button button--secondary" href="${escapeHtml(publicUrl(REPORT_ABUSE, origin))}">${REPORT_LABEL}</a>
      ${signOut(session.csrf)}<a class="button button--quiet" href="${escapeHtml(publicUrl(DELETE_ACCOUNT, origin))}">Delete account</a>`,
    origin,
    server,
    guild,
    identity,
  });
}
const homeAction = (origin?: string) =>
  `<a class="button button--primary" href="${origin ? publicUrl("/", origin) : "/"}">Home</a>`;

// The public site and app hosts also use these two error pages.
const errorBrand = (origin?: string) =>
  origin && hostRole(new URL(origin).hostname) === "auth" ? "auth" : "launcher";

/** The page for a failure nobody planned for. */
export function errorPage(origin?: string, theme?: Theme) {
  return shell({
    title: "Something went wrong",
    theme,
    status: 500,
    brand: errorBrand(origin),
    actions: homeAction(origin),
    origin,
  });
}
export function accessError(
  kind: AccessError,
  status: number,
  next = DEFAULT_RETURN,
  signOutToken?: string,
  origin?: string,
  theme?: Theme,
) {
  const title = {
    expired: "Sign in again",
    cancelled: "Discord sign-in cancelled",
    discord: "Discord sign-in failed",
    setup: "Sign-in unavailable",
    missing: "Page not found",
  }[kind];
  const action =
    kind === "missing"
      ? homeAction(origin)
      : kind === "setup"
        ? `<a class="button button--primary" href="${login(next)}">Try again</a>`
        : discordAction(
            next,
            kind === "expired" ? "Sign in with Discord" : "Try again",
          );
  return shell({
    title,
    theme,
    status,
    brand: kind === "missing" ? errorBrand(origin) : "auth",
    app: entryApp(next),
    actions: action + signOut(signOutToken),
    origin,
  });
}

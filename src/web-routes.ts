import {
  DISCORD_METHOD,
  SIGN_IN_METHODS,
  type SignInMethod,
} from "./accounts/methods.ts";
import {
  CODE_EXPIRED,
  CODE_LABEL,
  CODE_SENT_AFTER,
  CODE_SENT_BEFORE,
  CODE_WRONG,
  CONTINUE,
  EMAIL_INVALID,
  EMAIL_LABEL,
  EMAIL_LIMITED,
  LINK_CANCEL,
  LINK_CHOICE,
  LINK_ELSEWHERE,
  LINK_EXPIRED,
  LINK_IN_APP,
  LINK_WITH_DISCORD,
  linkContinueTitle,
  linkEmailTitle,
  linkProviderTitle,
  PASSWORD_LABEL,
  PASSWORD_WRONG,
  providerNotLinked,
  REPORT_LABEL,
  SIGN_IN,
  SIGN_IN_OR,
  UNKNOWN_EMAIL_HEADING,
  USE_ANOTHER_EMAIL,
} from "./copy.ts";
import { DELETE_ACCOUNT, productHead, REPORT_ABUSE } from "./core/app-head.ts";
import { iconColors, iconImage } from "./core/app-icons.ts";
import {
  APP_DEFAULT_ACCENTS,
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_THEME,
  type Product,
} from "./core/app-names.ts";
import {
  availableEditions,
  editionNames,
  prideStripe,
} from "./core/editions.ts";
import { type JerseyHint, jerseyColors } from "./core/jerseys.ts";
import { canOpenSignIn } from "./core/native-client.ts";
import {
  chooseJersey,
  entryApp,
  SWEATER,
  type SweaterProps,
  sweaterFor,
  sweaterStyle,
} from "./core/sweater.ts";
import {
  type Appearance,
  jerseySwatch,
  palette,
  productPalette,
  standardThemes,
  type TeamPalette,
  THEMES,
  type Theme,
} from "./core/theme.ts";
import type { Env } from "./env.ts";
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
export type ServerBrand = {
  name: string;
  icon: string | null;
  jersey?: JerseyHint;
};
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
function sweaterFace(art: ReturnType<typeof sweaterFor>, mark?: string) {
  const detail =
    art.side === "front"
      ? `<image href="${mark ?? art.mark}" x="160" y="219" width="128" height="128"/>`
      : `<text x="224" y="193" clip-path="url(#cut)"${art.width ? ` textLength="${art.width}"` : ""} lengthAdjust="spacingAndGlyphs">${escapeHtml(art.label)}</text>${art.digits.map(({ x, href }) => `<use href="${href}" x="${x}" y="218"/>`).join("")}`;
  return `<g class="sweater-${art.side}"><use href="${SWEATER}#${art.side}"/>
    <g class="sweater-stitches">${detail}</g></g>`;
}
/** Keep the hanger, sleeves and destination trim in place while the collar and stitching change sides. */
function sweater(props: SweaterProps, turning: boolean, mark?: string) {
  const art = sweaterFor(props);
  return `<div class="sweater-rack${turning ? " sweater-turn" : ""}"><svg class="sweater" data-kit="${art.kit}" viewBox="0 0 448 480" aria-hidden="true">
    <defs>
      <clipPath id="cut"><use href="${SWEATER}#fabric"/></clipPath>
    </defs>
    <use href="${SWEATER}#body"/>
    <use class="sweater-body" href="${SWEATER}#fabric"/>
    <g clip-path="url(#cut)"><use href="${SWEATER}#panels"/></g>
    ${turning ? sweaterFace(sweaterFor({ app: props.app, jersey: props.jersey }), mark) : ""}
    ${sweaterFace(art, mark)}
  </svg>${turning ? `<svg class="sweater sweater-edge" viewBox="0 0 448 480" aria-hidden="true"><use href="${SWEATER}#edge"/></svg>` : ""}</div>`;
}

// Bind the one generated stylesheet to this response. No arbitrary inline
// styles or scripts, and no team data in stylesheet URLs or shared caches.
export const accessStyleNonce = new WeakMap<Response, string>();
const paletteCss = (tokens: ReturnType<typeof productPalette>) =>
  Object.entries(tokens)
    .map(([name, value]) => `--palette${name.slice(1)}:${value}`)
    .join(";");

export function shell({
  title,
  actions,
  status = 200,
  heading = `<h1>${title}</h1>`,
  origin,
  server,
  theme = "app",
  iconChoice = "app",
  jerseyHint,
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
  iconChoice?: Theme;
  jerseyHint?: JerseyHint;
  onward?: string;
  themeAction?: string;
  customize?: boolean;
  brand?: "auth" | "launcher";
}) {
  const site = (path: string) => (origin ? publicUrl(path, origin) : path);
  const settings = customize && !onward && status === 200;
  const hint = art.identity?.jersey ?? jerseyHint;
  const jersey = chooseJersey(hint);
  const team = jersey
    ? { color: jersey.primary, jerseyColors: jerseyColors(hint?.jerseyColors) }
    : undefined;
  const tokens = productPalette(app, theme, team);
  const scheme = tokens["--ground"]
    ? theme === "team-light"
      ? "light"
      : "dark"
    : undefined;
  const customMark = (id: Product) =>
    iconChoice === "app" && scheme !== "light"
      ? undefined
      : iconImage(id, iconColors(id, iconChoice, team));
  const logo = customMark(brand) ?? iconImage(brand);
  const nonce = jersey ? crypto.randomUUID() : undefined;
  const kit = Object.entries(sweaterStyle(jersey) ?? {})
    .map(([key, value]) => `${key}:${value}`)
    .join(";");
  const style = nonce
    ? `<style nonce="${nonce}">.access-surface .sweater{${kit}}
    @media screen and (forced-colors:none) {
      :root[data-product][data-theme]{${paletteCss(tokens)};${scheme === "light" ? `--auth-mark:${APP_MARK_ACCENTS.auth.ink}` : ""}}
      ${(["team", "team-light", "team-dark"] as const)
        .map((mode) => {
          const option = productPalette(app, mode, team);
          return `:root[data-product] #theme-picker [value="${mode}"]{${teamSample(option)}}`;
        })
        .join("")}
    }</style>`
    : "";
  const tabs = productHead(
    brand,
    settings
      ? !!origin && hostMode(new URL(origin).hostname) !== "single"
      : undefined,
  );
  const name =
    brand === "auth"
      ? 'Sharpen <span class="entry-auth">Auth</span>'
      : "Sharpen";
  const header = `<header class="site-top"><a class="site-lockup" href="${site("/")}"><img src="${logo}" alt="" width="30" height="30"><span>${name}</span></a>${entryServer(server)}${settings ? themeButton : ""}</header>`;
  const footer = `<footer class="entry-footer"><nav aria-label="Legal and support"><a href="${site("/docs")}">Guides</a><a href="${site("/terms")}">Terms</a><a href="${site("/privacy")}">Privacy</a><a href="mailto:support@sharpen.here">support@sharpen.here</a></nav></footer>`;
  const response = new Response(
    `<!doctype html><html lang="en" data-product="${app}" data-theme="${theme}"${scheme ? ` data-scheme="${scheme}"` : ""}><head><meta charset="utf-8"><meta name="referrer" content="${onward ? "no-referrer" : "same-origin"}">
    ${onward ? `<noscript><meta http-equiv="refresh" content="0;url=${onward}"></noscript><script defer src="/entry/handoff.js"></script>` : ""}
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="color-scheme" content="${scheme ?? "dark"}">
    <meta name="theme-color" content="${tokens["--ground"] ?? APP_THEME}"><title>${title} · Sharpen</title>
    ${iconChoice === "app" ? tabs : tabs.replace(`/app-icons/${brand}/favicon.svg`, logo)}
    <link rel="preload" href="/fonts/archivo-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/access.css">${style}</head>
    <body class="access-page"><a class="skip-link" href="#main">Skip to content</a>
    <div class="access-surface">
      <div class="wardrobe">${header}${sweater({ app, ...art, jersey }, Boolean(onward), customMark(app))}</div>
      <div class="entry-content">
        <main id="main" class="entry-body" tabindex="-1">${heading}<div class="access-actions">${actions}</div></main>
        ${footer}
      </div>
    </div>${settings ? themePicker(theme, iconChoice, brand, team, themeAction) : ""}</body></html>`,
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
const login = (next: string) =>
  `${DISCORD_METHOD.start}?next=${encodeURIComponent(next)}`;
const icon = (
  action: "apps" | "profile" | "logout" | "palette" | "close" | "check",
) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><use href="/entry/actions.svg#${action}"/></svg>`;
function teamSample(tokens: ReturnType<typeof productPalette>) {
  const sample = jerseySwatch(tokens);
  return `--swatch:${sample ? `url("${sample}") center/100% 100%` : tokens["--primary"]};--swatch-edge:${sample ? "var(--line-strong)" : tokens["--primary-edge"]}`;
}
/** The shared stylesheet never contains an individual team palette. */
function accessPalettes() {
  function colors(fill: string) {
    return paletteCss(palette(fill));
  }
  const swatch = (fill: string) =>
    `--swatch:${fill};--swatch-edge:${palette(fill)["--primary-edge"]}`;
  const defaults = Object.entries(APP_DEFAULT_ACCENTS).map(([app, fill]) => {
    const root = `:root[data-product="${app}"]`;
    const schemes = (["team-light", "team-dark"] as const).map((mode) => {
      const tokens = productPalette(app as Product, mode);
      return `${root}[data-theme="${mode}"]{${paletteCss(tokens)};${mode === "team-light" ? `--auth-mark:${APP_MARK_ACCENTS.auth.ink}` : ""}}
      ${root} #theme-picker [value="${mode}"]{${teamSample(tokens)}}`;
    });
    return `${root}{${swatch(fill)};${colors(fill)}}${schemes.join("")}`;
  });
  const overrides = (["lime", ...editionNames] as const).map((choice) => {
    const tokens = productPalette("launcher", choice);
    return `:root[data-product][data-theme="${choice}"]{${paletteCss(tokens)}}
      #theme-picker [value="${choice}"]{${swatch(tokens["--primary"])}${choice === "pride" ? `;--swatch:url("${prideStripe}") center/100% 100%` : ""}}`;
  });
  return `@layer tokens {:root{--auth-mark:${APP_MARK_ACCENTS.auth.snow}}@media screen {${defaults.join("")}${overrides.join("")}}}`;
}
export const accessThemeStyles = accessPalettes();

const themeButton = `<button class="button button--quiet theme-trigger" type="button" aria-label="Theme picker" aria-haspopup="dialog" id="theme-open" commandfor="theme-picker" command="show-modal">${icon("palette")}<span>Theme</span></button>`;

/** Each button is a complete form submission. Closing a native dialog
 * leaves form controls intact, so there must be no unsaved radio draft. */
function themePicker(
  theme: Theme,
  iconChoice: Theme,
  brand: Product,
  team: TeamPalette | undefined,
  action?: string,
) {
  const options = (key: "theme" | "icon", choice: Theme) => {
    const button = (value: Theme) => {
      const label = THEMES[value];
      const selected = value === choice;
      const preview =
        key === "theme"
          ? '<span class="theme-swatch"></span>'
          : `<img class="icon-preview" src="${iconImage(brand, iconColors(brand, value, team))}" alt="" width="32" height="32">`;
      return `<button type="submit" class="theme-option" name="${key}" value="${value}" aria-pressed="${selected}"${selected && key === "theme" ? " autofocus" : ""}>${preview}${label}${selected ? icon("check") : ""}</button>`;
    };
    return `${standardThemes.map(button).join("")}<h3 class="theme-editions">Special editions</h3>${availableEditions().map(button).join("")}`;
  };
  return `<dialog id="theme-picker" class="choice-dialog" aria-label="Theme picker" closedby="any">
    <header class="choice-heading">
      <fieldset class="ui-fieldset ui-choices"><legend class="sr-only">Customize</legend>
        <div class="ui-segments">
          <label class="ui-choice"><input type="radio" name="appearance" value="theme" checked><span>Theme</span></label>
          <label class="ui-choice"><input type="radio" name="appearance" value="icon"><span>App icon</span></label>
        </div>
      </fieldset>
    <button class="button button--quiet icon-button" aria-label="Close" type="button" commandfor="theme-picker" command="close">${icon("close")}</button></header>
    <form class="theme-form" method="post"${action ? ` action="${escapeHtml(action)}"` : ""}>
      <div class="theme-options" data-choice="theme">${options("theme", theme)}</div>
      <div class="theme-options" data-choice="icon">${options("icon", iconChoice)}</div>
    </form>
  </dialog>`;
}

const signOut = (token?: string) =>
  token
    ? `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${escapeHtml(token)}"><button class="button button--quiet" type="submit">${icon("logout")}Sign out</button></form>`
    : "";
// Each available sign-in method supplies its own action. The surrounding page only arranges them.
const methodAction = (
  method: SignInMethod,
  next: string,
  label?: string,
  sheet?: string,
) =>
  `<a class="${method.button.className}" href="${method.start}?next=${encodeURIComponent(next)}${sheet ? `&amp;sheet=${encodeURIComponent(sheet)}` : ""}">${method.button.mark}${label ?? method.button.text}</a>`;
const discordAction = (next: string, label?: string) =>
  methodAction(DISCORD_METHOD, next, label);
/** One address on one line: it shortens with an ellipsis and its full value is the title. */
const addressLine = (address: string, before = "", after = "") =>
  `<p class="notice notice--neutral" role="status"><span class="address-line">${before ? `<span>${before}</span>` : ""}<bdi title="${escapeHtml(address)}">${escapeHtml(address)}</bdi>${after ? `<span>${after}</span>` : ""}</span></p>`;
/** Google on the left, Apple on the right, whatever the registry's order. */
const PROVIDER_ROW = ["google", "apple"];
const providerButton = (method: SignInMethod, next: string, sheet?: string) =>
  `<a class="${method.button.className}" href="${method.start}?next=${encodeURIComponent(next)}${sheet ? `&amp;sheet=${encodeURIComponent(sheet)}` : ""}" aria-label="${escapeHtml(method.button.text)}">${method.button.mark}<span class="provider-full">${escapeHtml(method.button.text)}</span><span class="provider-short" aria-hidden="true">${escapeHtml(method.label)}</span></a>`;
/** The step after the email field. An error belongs to the step it was answered on. */
export type SignInStep =
  | { kind: "email"; error?: "invalid" | "limited" | "expired" }
  | { kind: "code"; address: string; request: string; error?: "wrong" }
  | { kind: "password"; address: string; error?: "wrong" | "limited" };

const stepError = (id: string, message: string | undefined) =>
  message
    ? `<p class="field-error" id="${id}" role="alert">${message}</p>`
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
  const another = `<a class="button button--quiet" href="${escapeHtml(origin ? publicUrl(restart, origin) : restart)}">${USE_ANOTHER_EMAIL}</a>`;
  const failed = step.error !== undefined;
  const message =
    step.error === undefined
      ? undefined
      : step.error === "limited"
        ? EMAIL_LIMITED
        : step.kind === "password"
          ? PASSWORD_WRONG
          : STEP_ERRORS[step.error];
  const error = (id: string) => stepError(id, message);
  const form = (body: string, button: string, extra = "") =>
    `<form class="stack sign-in-form" method="post" action="${escapeHtml(action)}" novalidate>${hidden("next", next)}${extra}${body}<button type="submit" class="button button--secondary">${button}</button></form>`;
  if (step.kind === "code")
    return (
      form(
        `${addressLine(step.address, CODE_SENT_BEFORE, CODE_SENT_AFTER)}
      <div class="field">
        <label for="sign-in-code">${CODE_LABEL}</label>
        <input id="sign-in-code" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" enterkeyhint="go" autofocus required${failed ? ' aria-describedby="sign-in-error" aria-invalid="true"' : ""}>
        ${error("sign-in-error")}
      </div>`,
        SIGN_IN,
        `${hidden("step", "code")}${hidden("request", step.request)}${hidden("email", step.address)}`,
      ) + another
    );
  if (step.kind === "password")
    return (
      form(
        `${addressLine(step.address)}
      <div class="field">
        <label for="sign-in-password">${PASSWORD_LABEL}</label>
        <input id="sign-in-password" type="password" name="password" autocomplete="current-password" enterkeyhint="go" autofocus required${failed ? ' aria-describedby="sign-in-error" aria-invalid="true"' : ""}>
        ${error("sign-in-error")}
      </div>`,
        SIGN_IN,
        `${hidden("step", "password")}${hidden("username", step.address)}`,
      ) + another
    );
  return form(
    `<div class="field">
        <label for="sign-in-email">${EMAIL_LABEL}</label>
        <input id="sign-in-email" type="email" name="email" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="go"${failed ? ' autofocus aria-describedby="sign-in-error" aria-invalid="true"' : ""} required>
        ${error("sign-in-error")}
      </div>`,
    CONTINUE,
    hidden("step", "email"),
  );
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
  return `${discord.join("")}${providers}${divider}${emailForm(next, origin, step, sheet)}`;
}

/** The one sign-in screen for a signed-out person. `next` is already validated. */
export function signInPage(
  next = DEFAULT_RETURN,
  server?: ServerBrand,
  origin?: string,
  theme?: Theme,
  step: SignInStep = { kind: "email" },
  userAgent = "",
  sheet?: string,
  env?: Env,
  iconChoice?: Theme,
) {
  const app = entryApp(next);
  const title = app ? `Sign in to ${APP_NAMES[app]}` : "Sign in";
  return shell({
    title,
    theme,
    iconChoice,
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
    heading: `<h1>${app ? `Sign in to <span>${APP_NAMES[app]}</span>` : title}</h1>${entryServer(server)}`,
    actions: signInActions(next, origin, step, userAgent, sheet, env),
    // After an unsuccessful POST the destination came from the form body.
    themeAction:
      step.kind !== "email" || step.error
        ? origin
          ? publicUrl(
              `/signin?next=${encodeURIComponent(next)}${sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""}`,
              origin,
            )
          : undefined
        : undefined,
    origin,
  });
}

/** The pages a mailed link opens on the auth host. Nothing here loads from another origin or sends a referrer. */
export type EmailLinkPage =
  | { kind: "continue"; token: string; next: string }
  | { kind: "in-app" }
  | { kind: "elsewhere"; next: string }
  | { kind: "expired" }
  | { kind: "not-linked" };
export function emailLinkPage(
  page: EmailLinkPage,
  origin: string,
  appearance?: Appearance,
) {
  const again = (next?: string) =>
    `<a class="button button--primary" href="${escapeHtml(publicUrl(`/signin${next ? `?next=${encodeURIComponent(next)}` : ""}`, origin))}">${SIGN_IN}</a>`;
  const app = page.kind === "continue" ? entryApp(page.next) : null;
  const heading = {
    continue: app ? linkContinueTitle(APP_NAMES[app]) : SIGN_IN,
    "in-app": LINK_IN_APP,
    elsewhere: LINK_ELSEWHERE,
    expired: LINK_EXPIRED,
    "not-linked": UNKNOWN_EMAIL_HEADING,
  }[page.kind];
  const signIn = publicUrl("/signin", origin);
  const linkAction =
    signIn === "/signin" ? "/auth/email" : new URL("/auth/email", signIn).href;
  const actions =
    page.kind === "continue"
      ? `<form method="post" action="${escapeHtml(linkAction)}"><input type="hidden" name="token" value="${escapeHtml(page.token)}"><button type="submit" class="button button--primary">${CONTINUE}</button></form>`
      : page.kind === "elsewhere"
        ? again(page.next)
        : page.kind === "expired"
          ? again()
          : "";
  return shell({
    title: heading,
    ...appearance,
    status: page.kind === "expired" ? 400 : 200,
    app: app ?? undefined,
    heading: `<h1>${escapeHtml(heading)}</h1>`,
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
    heading: `<h1>${UNKNOWN_EMAIL_HEADING}</h1>`,
    actions: `<form method="post" action="${escapeHtml(authAction("/auth/email/attach", origin))}"><input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit" class="${DISCORD_METHOD.button.className}">${DISCORD_METHOD.button.mark}${LINK_WITH_DISCORD}</button></form>`,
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
  const interactive = `/auth/discord?interactive=1&next=${encodeURIComponent(next)}`;
  return shell({
    title: escapeHtml(title),
    ...appearance,
    app: entryApp(next) ?? undefined,
    heading: `<h1>${escapeHtml(title)}</h1>`,
    actions: sheet
      ? methodAction(DISCORD_METHOD, next, undefined, sheet)
      : `<a class="${DISCORD_METHOD.button.className}" href="${escapeHtml(authAction(interactive, origin))}">${DISCORD_METHOD.button.mark}${LINK_WITH_DISCORD}</a>`,
    origin,
  });
}

/** After Discord: the signed-in person decides whether this joins their account. */
function confirmPage(
  title: string,
  csrf: string,
  next: string,
  origin: string,
  appearance?: Appearance,
) {
  return shell({
    title: escapeHtml(title),
    ...appearance,
    app: entryApp(next) ?? undefined,
    heading: `<h1>${escapeHtml(title)}</h1>`,
    actions: `<form method="post" action="${escapeHtml(authAction("/auth/link", origin))}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button type="submit" name="choice" value="link" class="button button--primary">${LINK_CHOICE}</button><button type="submit" name="choice" value="cancel" class="button button--secondary">${LINK_CANCEL}</button></form>`,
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
) {
  return shell({
    title: escapeHtml(title),
    ...appearance,
    status,
    heading: `<h1>${escapeHtml(title)}</h1>`,
    actions: `<a class="button button--primary" href="${escapeHtml(loginReturnUrl(next, origin))}">${CONTINUE}</a>`,
    origin,
  });
}
/** Only a verified number gets a turn. The destination’s original dark sweater keeps its trim. */
export function handoffPage(
  identity: PlayerIdentity,
  next: string,
  origin: string,
  theme?: Theme,
  iconChoice?: Theme,
) {
  const app = entryApp(next);
  const onward = escapeHtml(loginReturnUrl(next, origin));
  return shell({
    title: "Signed in",
    iconChoice,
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
  iconChoice?: Theme,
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
    iconChoice,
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
export function errorPage(origin?: string, appearance?: Appearance) {
  return shell({
    title: "Something went wrong",
    ...appearance,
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
  appearance?: Appearance,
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
    ...appearance,
    status,
    brand: kind === "missing" ? errorBrand(origin) : "auth",
    app: entryApp(next),
    actions: action + signOut(signOutToken),
    origin,
  });
}

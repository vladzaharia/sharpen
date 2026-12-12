import { APP_NAMES, appMarkPath } from "./core/app-names.ts";
import { ownerOf, publicUrl } from "./hosts.ts";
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
const escapeHtml = (value: string) =>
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
const shell = (
  title: string,
  body: string,
  status: number,
  heading = `<h1>${title}</h1>`,
  origin?: string,
) => {
  const site = (path: string) => (origin ? publicUrl(path, origin) : path);
  const header = `<header class="site-top"><div class="site-wrap"><a class="site-lockup" href="${site("/")}"><img src="/brand/four-reverse.svg" alt="" width="32" height="32"><span>Sharpen</span></a></div></header>`;
  const footer = `<footer class="site-foot"><div class="site-wrap"><nav aria-label="Legal and support"><a href="${site("/docs")}">Guides</a><a href="${site("/terms")}">Terms</a><a href="${site("/privacy")}">Privacy</a><a href="mailto:support@sharpen.here">support@sharpen.here</a></nav></div></footer>`;
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="referrer" content="same-origin"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#0f161c"><title>${title} · Sharpen</title><link rel="icon" type="image/svg+xml" href="/brand/four-favicon-32.svg"><link rel="icon" type="image/png" sizes="32x32" href="/brand/favicon-32.png"><meta name="color-scheme" content="dark"><link rel="preload" href="/fonts/public-sans-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/fonts/big-shoulders-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/access.css"><body class="access-page"><a class="skip-link" href="#main">Skip to content</a><div class="access-surface">${header}<main id="main" class="entry" tabindex="-1"><section class="entry-card">${heading}${body}</section></main>${footer}</div></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
};
const login = (next: string) =>
  `/auth/discord?next=${encodeURIComponent(next)}`;
const signOut = (token?: string) =>
  token
    ? `<div class="access-actions"><form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${token}"><button class="button button--secondary" type="submit">Sign out</button></form></div>`
    : "";
/** Discord's logo, for the one button that starts Discord sign-in. */
const DISCORD_MARK =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>';
// Each available sign-in method supplies its own action. The surrounding page only arranges them.
const discordAction = (next: string, label = "Continue with Discord") =>
  `<a class="button button--discord" href="${login(next)}">${DISCORD_MARK}${label}</a>`;
const signInMethods = [discordAction];

/** The one sign-in screen for a signed-out person. `next` is already validated. */
export function signInPage(
  next = DEFAULT_RETURN,
  server?: ServerBrand,
  origin?: string,
) {
  const role = ownerOf(next);
  const app =
    role === "admin"
      ? "dashboard"
      : role === "player" || role === "gameday" || role === "sharpening"
        ? role
        : undefined;
  const title = app ? `Sign in to ${APP_NAMES[app]}` : "Sign in";
  return shell(
    title,
    `${entryServer(server)}<div class="access-actions">${signInMethods.map((action) => action(next)).join("")}</div>`,
    200,
    app
      ? `<div class="entry-person"><img src="${appMarkPath(app)}" alt="" width="36" height="36"><h1>${title}</h1></div>`
      : undefined,
    origin,
  );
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
  account?: { identity?: PlayerIdentity; guild?: string },
) {
  const { identity, guild } = account ?? {};
  const name = escapeHtml(identity?.name || session.name);
  const jersey = identity?.number
    ? ` <span class="entry-number">#${escapeHtml(identity.number)}</span>`
    : "";
  const apps = escapeHtml(
    publicUrl(withGuild("/apps?from=app", guild), origin),
  );
  return shell(
    `Signed in as ${name}`,
    `<a class="button button--primary" href="${apps}">Open my apps</a>${signOut(session.csrf)}`,
    200,
    `<div class="entry-person"><img class="entry-avatar" src="${avatarUrl(session.id, session.avatar)}" width="44" height="44" alt=""><h1>${name}${jersey}</h1></div>`,
    origin,
  );
}
/** The page for a failure nobody planned for. */
export function errorPage(origin?: string) {
  return shell(
    "Something went wrong",
    `<div class="access-actions"><a class="button button--primary" href="${origin ? publicUrl("/", origin) : "/"}">Home</a></div>`,
    500,
    undefined,
    origin,
  );
}
export function accessError(
  kind: AccessError,
  status: number,
  next = DEFAULT_RETURN,
  signOutToken?: string,
  origin?: string,
) {
  const title = {
    expired: "Sign in again",
    cancelled: "Discord sign-in cancelled",
    discord: "Discord sign-in failed",
    setup: "Sign-in unavailable",
    missing: "Page not found",
  }[kind];
  if (kind === "missing" || kind === "setup") {
    const home = origin ? publicUrl("/", origin) : "/";
    return shell(
      title,
      `<div class="access-actions"><a class="button button--primary" href="${kind === "missing" ? home : login(next)}">${kind === "missing" ? "Home" : "Try again"}</a></div>${signOut(signOutToken)}`,
      status,
      undefined,
      origin,
    );
  }
  return shell(
    title,
    `<div class="access-actions">${discordAction(next, kind === "expired" ? "Sign in with Discord" : "Try again")}</div>${signOut(signOutToken)}`,
    status,
    undefined,
    origin,
  );
}

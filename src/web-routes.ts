const operatorPages = [
  "/",
  "/dashboard",
  "/sessions",
  "/hollows",
  "/requests",
  "/settings",
  "/profiles",
  "/teams",
  "/games",
  "/players",
  "/league",
  "/labels",
  "/apps",
  "/apps/sharpening",
  "/apps/gameday",
];

export function dashboardPage(path: string) {
  return (
    operatorPages.includes(path) ||
    path === "/profile" ||
    /^\/events\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/teams\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/games\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/league\/seasons\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/apps\/gameday\/[A-Za-z0-9_-]{1,100}$/.test(path) ||
    /^\/s\/[0-9A-HJKMNP-TV-Z]{12}$/i.test(path)
  );
}

export const DEFAULT_RETURN = "/profile";
type AccessError = "expired" | "cancelled" | "discord" | "setup" | "missing";
const shell = (title: string, body: string, status: number) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#111619"><title>${title} · Sharpen</title><link rel="icon" href="/icon.svg"><meta name="color-scheme" content="dark"><link rel="stylesheet" href="/access.css"><main id="main" class="entry"><section class="panel entry-card"><img src="/icon.svg" width="46" height="46" alt="Sharpen"><h1>${title}</h1>${body}<nav class="legal" aria-label="Legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></section></main></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
const login = (next: string) =>
  `/auth/discord?next=${encodeURIComponent(next)}`;
const signOut = (token?: string) =>
  token
    ? `<div class="access-actions"><form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${token}"><button class="button button--secondary" type="submit">Sign out</button></form></div>`
    : "";
/** Primary action, then the two direct destinations, in focus order. */
const entryBody = (action: string, next: string, signOutToken?: string) =>
  `<div class="access-actions"><a class="button button--primary" href="${login(next)}">${action}</a></div><div class="access-links"><a class="button button--secondary" href="${login("/apps")}">Apps</a><a class="button button--secondary" href="${login("/dashboard")}">Dashboard</a></div>${signOut(signOutToken)}`;
/** The one sign-in screen for a signed-out person. `next` is already validated. */
export function signInPage(next = DEFAULT_RETURN) {
  return shell("Sign in", entryBody("Continue with Discord", next), 200);
}
export function accessError(
  kind: AccessError,
  status: number,
  next = DEFAULT_RETURN,
  signOutToken?: string,
) {
  const title = {
    expired: "Sign in again",
    cancelled: "Discord sign-in cancelled",
    discord: "Discord sign-in failed",
    setup: "Sign-in unavailable",
    missing: "Page not found",
  }[kind];
  if (kind === "missing" || kind === "setup")
    return shell(
      title,
      `<div class="access-actions"><a class="button button--primary" href="${kind === "missing" ? "/" : login(next)}">${kind === "missing" ? "Home" : "Try again"}</a></div>${signOut(signOutToken)}`,
      status,
    );
  return shell(
    title,
    entryBody(
      kind === "expired" ? "Sign in with Discord" : "Try again",
      next,
      signOutToken,
    ),
    status,
  );
}

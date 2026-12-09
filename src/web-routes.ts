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

type AccessError = "expired" | "cancelled" | "discord" | "setup" | "missing";
export function accessError(
  kind: AccessError,
  status: number,
  next = "/",
  signOutToken?: string,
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
      ? "Home"
      : kind === "expired"
        ? "Sign in with Discord"
        : "Try again";
  const href =
    kind === "missing" ? "/" : `/auth/discord?next=${encodeURIComponent(next)}`;
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#111619"><title>${title} · Sharpen</title><link rel="icon" href="/icon.svg"><meta name="color-scheme" content="dark"><link rel="stylesheet" href="/access.css"><main id="main" class="entry"><section class="panel entry-card"><img src="/icon.svg" width="46" height="46" alt="Sharpen"><h1>${title}</h1><div class="access-actions"><a class="button button--primary" href="${href}">${action}</a>${signOutToken ? `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${signOutToken}"><button class="button button--secondary" type="submit">Sign out</button></form>` : ""}</div><nav class="legal" aria-label="Legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></section></main></html>`,
    {
      status,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    },
  );
}

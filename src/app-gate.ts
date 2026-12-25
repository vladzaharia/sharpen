import { SESSION_TOKEN_COOKIE } from "./accounts/session";
import { loginSession } from "./auth";
import { PINNED_ACCOUNT } from "./core/app-head";
import { nativeClient } from "./core/native-client";
import { oldestBuild, updateBy } from "./core/oldest-build";
import type { Env } from "./env";
import {
  hostMode,
  hostRole,
  internalPath,
  originOf,
  ownerOf,
  publicUrl,
} from "./hosts";
import { updateHref, updatePage } from "./web-routes";

/** Writes a page keeps and sends later. Every page ever shipped keeps them on a 503. */
const queued = (method: string, path: string) =>
  path === "/api/player/action" ||
  path === "/api/gameday/action" ||
  (method === "POST" && path.startsWith("/api/gameday/bench/"));
const STATIC_FILE =
  /\.(?:css|js|mjs|png|jpe?g|gif|svg|webp|ico|woff2?|webmanifest|txt|mp4|webm)$/i;

/** What an app of any age may still reach: signing out, deleting an account and what a phone needs. */
async function open(request: Request, env: Env, url: URL) {
  const { pathname } = url;
  const { method } = request;
  const role = hostRole(url.hostname);
  const single = hostMode(url.hostname) === "single";
  if (
    pathname === "/health" ||
    pathname.startsWith("/.well-known/") ||
    pathname.startsWith("/hollow-images/") ||
    pathname === "/native/callback" ||
    pathname === "/native/updates" ||
    pathname === "/api/player/device" ||
    pathname === "/api/gameday/device" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    (!pathname.startsWith("/api/") && STATIC_FILE.test(pathname)) ||
    role === "docs" ||
    ownerOf(internalPath(url)) === "docs"
  )
    return true;
  if (!single && role !== "auth") return false;
  if (pathname === "/api/session") return method === "GET";
  if (pathname === "/api/logout" || pathname === "/auth/logout")
    return method === "POST";
  if (pathname === "/signin")
    return (
      (url.search === "?delete=account" || url.search === "?report=abuse") &&
      (method === "GET" || method === "POST")
    );
  // The account page holds the sign-out button, so only a signed-in person gets it.
  return (
    method === "GET" &&
    pathname === (single ? PINNED_ACCOUNT : "/") &&
    !!(await loginSession(request, env, true).catch(() => null))
  );
}

/** The day this app stops working and where its newer one is, while that day is ahead. */
async function notice(
  request: Request,
  env: Env,
  { product, platform, build }: NonNullable<ReturnType<typeof nativeClient>>,
) {
  const by = await updateBy(env, product, platform, build);
  return Response.json(
    {
      by,
      href: updateHref(request, product === "Stride" ? "player" : "gameday"),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/** Stops an app that is too old, whether or not anyone is signed in. Browsers are never stopped. */
export async function appGate(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  const client = nativeClient(request.headers.get("User-Agent") ?? "");
  if (!client) return null;
  if (url.pathname === "/api/app-update" && request.method === "GET")
    return notice(request, env, client);
  if (await open(request, env, url)) return null;
  const oldest = await oldestBuild(env, client.product, client.platform);
  if (oldest === null || (client.build ?? 0) >= oldest) return null;
  const app = client.product === "Stride" ? "player" : "gameday";
  if (url.pathname.startsWith("/api/"))
    return Response.json(
      { error: `Update ${client.product}`, code: "update-app" },
      {
        status: queued(request.method, url.pathname) ? 503 : 426,
        headers: { "Cache-Control": "no-store" },
      },
    );
  const own = publicUrl(`/apps/${app}`, url.origin);
  const home = new URL(own, url);
  const onOwn =
    url.origin === home.origin &&
    (hostMode(url.hostname) !== "single" ||
      url.pathname === own ||
      url.pathname.startsWith(`${own}/`));
  if (request.method !== "GET" || url.pathname.startsWith("/auth/") || !onOwn)
    return Response.redirect(home.href, 303);
  const signedIn = (request.headers.get("Cookie") ?? "").includes(
    `${SESSION_TOKEN_COOKIE}=`,
  );
  return updatePage(
    request,
    app,
    signedIn
      ? hostMode(url.hostname) === "single"
        ? PINNED_ACCOUNT
        : `${originOf(url.origin, "auth")}/`
      : undefined,
  );
}

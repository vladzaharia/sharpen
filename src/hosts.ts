import { HOME_ME } from "./core/player-paths.ts";
import { CANONICAL_ORIGIN } from "./origin.ts";

/** The public subdomain and internal root of each app. Single-host environments serve the same paths on one origin. */
const HOST_ROOT = {
  go: "/go",
  auth: "/signin",
  home: "/apps",
  admin: "/dashboard",
  gameday: "/apps/gameday",
  player: "/apps/player",
  sharpening: "/apps/sharpening",
  docs: "/docs",
  rinks: "/rinks",
} as const;
type Subdomain = keyof typeof HOST_ROOT;
export type HostRole = "apex" | Subdomain;
export type HostMode = "production" | "dev" | "single";
export const HOST_ROLES: readonly HostRole[] = [
  "apex",
  ...(Object.keys(HOST_ROOT) as Subdomain[]),
];

const APP_SUBDOMAINS = {
  admin: "frontoffice",
  gameday: "rally",
  player: "stride",
  sharpening: "grind",
} as const satisfies Partial<Record<Subdomain, string>>;

type AppHost = keyof typeof APP_SUBDOMAINS;
const isAppHost = (role: string): role is AppHost =>
  Object.hasOwn(APP_SUBDOMAINS, role);
export const LEGACY_APP_HOSTS = Object.keys(APP_SUBDOMAINS) as AppHost[];

const APEX = new URL(CANONICAL_ORIGIN).hostname;
const DEV_APEX = "sharpen.localhost";

/** A hostname in lower case without one trailing dot, so `go.sharpen.here.` is `go.sharpen.here`. */
const bareHost = (hostname: string) =>
  hostname.toLowerCase().replace(/\.$/, "");

export function hostMode(hostname: string): HostMode {
  const host = bareHost(hostname);
  if (host === APEX || host.endsWith(`.${APEX}`)) return "production";
  if (host === DEV_APEX || host.endsWith(`.${DEV_APEX}`)) return "dev";
  return "single";
}

const rootOf = (mode: HostMode) => (mode === "dev" ? DEV_APEX : APEX);

/** The role a host plays. Single-host mode is always the apex; a name nobody owns is null. */
export function hostRole(hostname: string): HostRole | null {
  const mode = hostMode(hostname);
  if (mode === "single") return "apex";
  const host = bareHost(hostname);
  const root = rootOf(mode);
  if (host === root) return "apex";
  const label = host.slice(0, -root.length - 1);
  if (label === "guides" || label === "guide") return "docs";
  if (Object.hasOwn(HOST_ROOT, label)) return label as Subdomain;
  return (
    LEGACY_APP_HOSTS.find((role) => APP_SUBDOMAINS[role] === label) ?? null
  );
}

/** Hosts that only send every page on to the guides: their first one, and the one without the s. */
const GUIDES_ALIASES = ["docs", "guide"];
export function aliasGuidesHost(hostname: string): boolean {
  const mode = hostMode(hostname);
  return (
    mode !== "single" &&
    GUIDES_ALIASES.some(
      (label) => bareHost(hostname) === `${label}.${rootOf(mode)}`,
    )
  );
}

/** The Domain of the session cookie, or undefined where the cookie stays host-only. */
export function cookieDomain(hostname: string): string | undefined {
  const mode = hostMode(hostname);
  return mode === "single" ? undefined : rootOf(mode);
}

/** Game ids are UUIDs; no other single segment is ever a game. */
const GAME_ID =
  /^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The path the app serves for a public URL: a host-rooted path maps onto its app. The query is not part of the path. */
export function internalPath(url: URL): string {
  const role = hostRole(url.hostname);
  const { pathname } = url;
  if (!role || role === "apex") return pathname;
  const root = HOST_ROOT[role];
  if (pathname === "/") return root;
  if (role === "docs" || role === "rinks")
    return ownerOf(pathname) === role ? pathname : `${root}${pathname}`;
  if (role === "gameday" && GAME_ID.test(pathname)) return `${root}${pathname}`;
  return pathname;
}

const pathOnly = (path: string) => path.split(/[?#]/, 1)[0] ?? path;

/** The host that owns an internal destination. A selected person belongs to the dashboard. */
export function ownerOf(full: string): HostRole {
  const path = pathOnly(full);
  if (path === HOST_ROOT.docs || path.startsWith(`${HOST_ROOT.docs}/`))
    return "docs";
  if (path === HOST_ROOT.rinks || path.startsWith(`${HOST_ROOT.rinks}/`))
    return "rinks";
  const app = legacyAppRole(path);
  if (app) return app;
  if (/^\/s\//i.test(path)) return "sharpening";
  if (path === "/profile")
    return new URL(full, `https://${APEX}`).searchParams.get("id")
      ? "admin"
      : "player";
  if (path === HOST_ROOT.home || path === HOME_ME) return "home";
  if (path === HOST_ROOT.auth) return "auth";
  if (path === HOST_ROOT.go) return "go";
  if (
    path === HOST_ROOT.admin ||
    /^\/(?:sync-history|sessions|hollows|requests|settings|profiles|people|teams|games|players|suspensions|league|rules|labels|events|platform|setup)(?:\/|$)/.test(
      path,
    )
  )
    return "admin";
  return "apex";
}

/** The origin of a role beside `origin`: same scheme and port, other subdomain. */
export function originOf(origin: string, role: HostRole): string {
  const url = new URL(origin);
  const mode = hostMode(url.hostname);
  if (mode === "single") return url.origin;
  const root = rootOf(mode);
  const label = isAppHost(role)
    ? APP_SUBDOMAINS[role]
    : role === "docs"
      ? "guides"
      : role;
  url.hostname = role === "apex" ? root : `${label}.${root}`;
  return url.origin;
}

/** The original app origin, shared by old home-screen installs and their local data. */
export function legacyAppOrigin(
  origin: string,
  role: HostRole,
): string | undefined {
  const url = new URL(origin);
  const mode = hostMode(url.hostname);
  if (mode === "single" || !isAppHost(role)) return undefined;
  url.hostname = `${role}.${rootOf(mode)}`;
  return url.origin;
}

export const productionOrigins = () => [
  ...HOST_ROLES.map((role) => originOf(CANONICAL_ORIGIN, role)),
  ...LEGACY_APP_HOSTS.map((role) => `https://${role}.${APEX}`),
  ...GUIDES_ALIASES.map((label) => `https://${label}.${APEX}`),
];

/** The public address of an internal path, preserving its query and fragment. Single-host addresses stay relative. */
export function publicUrl(full: string, origin: string): string {
  if (hostMode(new URL(origin).hostname) === "single") return full;
  const path = pathOnly(full);
  const rest = full.slice(path.length);
  const role = ownerOf(full);
  if (role === "apex") return `${originOf(origin, role)}${full}`;
  const root = HOST_ROOT[role];
  const local = path === root ? "/" : path;
  const sub = path.slice(root.length);
  if (role === "docs" || role === "rinks") {
    // Guide screenshots are shared static assets at the same path on every host.
    const shown = path.startsWith("/docs/img/") ? path : sub || "/";
    return `${originOf(origin, role)}${shown}${rest}`;
  }
  const shown = role === "gameday" && GAME_ID.test(sub) ? sub : local;
  return `${originOf(origin, role)}${shown}${rest}`;
}

/** An app's old path on the apex (`/apps/<app>/...`): the app that owns it, or null for an unknown path. */
export function legacyAppRole(path: string) {
  if (!path.startsWith("/apps/")) return null;
  const app = path.slice("/apps/".length).split(/[/?#]/, 1)[0];
  return app === "gameday" || app === "player" || app === "sharpening"
    ? app
    : null;
}

/** Where a person signs in and comes back from: the auth host's page, or /signin where one origin serves everything. `next` is already a checked path; `server` is a validated guild id and signature, so the sign-in page keeps the server's brand. */
export function authUrl(
  origin: string,
  next: string,
  server?: { guild: string; sig?: string },
): string {
  const path =
    hostMode(new URL(origin).hostname) === "single" ? "/signin" : "/";
  const named = server
    ? `&guild=${server.guild}${server.sig ? `&sig=${server.sig}` : ""}`
    : "";
  if (legacyAppOrigin(origin, ownerOf(next)) === origin) {
    const returnPath = new URL(next, origin);
    returnPath.searchParams.set("legacyInstall", "1");
    next = returnPath.pathname + returnPath.search;
  }
  return `${originOf(origin, "auth")}${path}?next=${encodeURIComponent(next)}${named}`;
}

/** Finish sign-in on the originating install when it uses the former address of this same app. */
export function loginReturnUrl(next: string, origin: string): string {
  const path = new URL(next, origin);
  if (!path.searchParams.has("legacyInstall")) return publicUrl(next, origin);
  const legacy =
    path.searchParams.get("legacyInstall") === "1"
      ? legacyAppOrigin(origin, ownerOf(next))
      : undefined;
  path.searchParams.delete("legacyInstall");
  const target = publicUrl(path.pathname + path.search, origin);
  if (!legacy) return target;
  const local = new URL(target, origin);
  return legacy + local.pathname + local.search;
}

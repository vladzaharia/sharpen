/** The one host table. Production is sharpen.here and its subdomains, dev is *.sharpen.localhost, and every other host (127.0.0.1, workers.dev, the Activity proxy, tests) is single-host and behaves as one origin. */
export type HostMode = "production" | "dev" | "single";
export type HostRole =
  | "apex"
  | "go"
  | "auth"
  | "home"
  | "admin"
  | "gameday"
  | "player"
  | "sharpening"
  | "docs";

const APEX = "sharpen.here";
const DEV_APEX = "sharpen.localhost";

const SUBDOMAINS: Record<Exclude<HostRole, "apex">, string> = {
  go: "go",
  auth: "auth",
  home: "home",
  admin: "frontoffice",
  gameday: "rally",
  player: "stride",
  sharpening: "grind",
  docs: "docs",
};

/** Existing installs keep their origin, including their offline work and push subscription. */
export const LEGACY_APP_HOSTS = [
  "admin",
  "gameday",
  "player",
  "sharpening",
] as const;
export const PRODUCTION_DOMAINS = [
  APEX,
  ...[...Object.values(SUBDOMAINS), ...LEGACY_APP_HOSTS].map(
    (label) => `${label}.${APEX}`,
  ),
];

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
  const role = (Object.keys(SUBDOMAINS) as (keyof typeof SUBDOMAINS)[]).find(
    (key) => SUBDOMAINS[key] === label,
  );
  return role ?? LEGACY_APP_HOSTS.find((legacy) => legacy === label) ?? null;
}

/** Every role, apex first. */
export const HOST_ROLES: readonly HostRole[] = [
  "apex",
  ...(Object.keys(SUBDOMAINS) as Exclude<HostRole, "apex">[]),
];

/** Hosts that serve their own pages: every role, each app on its own host. */
export const PAGE_HOSTS: ReadonlySet<HostRole> = new Set<HostRole>(HOST_ROLES);

/** Hosts that run OAuth: auth only. Every other host sends the person there. */
const OAUTH_HOSTS: ReadonlySet<HostRole> = new Set<HostRole>(["auth"]);
export const oauthHost = (role: HostRole) => OAUTH_HOSTS.has(role);

/** Where a sign-in starts, by the host it was asked on: every host starts on auth and auth sends the person back out through `next`. */
export const OAUTH_START: Readonly<Record<HostRole, HostRole>> = {
  apex: "auth",
  auth: "auth",
  gameday: "auth",
  player: "auth",
  sharpening: "auth",
  go: "auth",
  home: "auth",
  admin: "auth",
  docs: "auth",
};

/** The table's answer for a host. */
export const startHostFor = (role: HostRole): HostRole => OAUTH_START[role];

/** The host a sign-in asked on `role` starts on. */
export const oauthStartHost = (role: HostRole): HostRole => startHostFor(role);

/** The Domain of the session cookie, or undefined where the cookie stays host-only. */
export function cookieDomain(hostname: string): string | undefined {
  const mode = hostMode(hostname);
  return mode === "single" ? undefined : rootOf(mode);
}

/** The internal path each host's root and sub-paths stand for. */
const HOST_ROOT: Partial<Record<HostRole, string>> = {
  go: "/go",
  auth: "/signin",
  home: "/apps",
  admin: "/dashboard",
  gameday: "/apps/gameday",
  player: "/apps/player",
  sharpening: "/apps/sharpening",
  docs: "/docs",
};

/** Game ids are UUIDs; no other single segment is ever a game. */
const GAME_ID =
  /^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The path the app serves for a public URL: a host-rooted path maps onto its app. The query is not part of the path. */
export function internalPath(url: URL): string {
  const role = hostRole(url.hostname);
  const { pathname } = url;
  if (!role || role === "apex") return pathname;
  const root = HOST_ROOT[role];
  if (!root) return pathname;
  if (pathname === "/") return root;
  if (role === "docs")
    return ownerOf(pathname) === "docs" ? pathname : `${root}${pathname}`;
  if (role === "gameday" && GAME_ID.test(pathname)) return `${root}${pathname}`;
  return pathname;
}

const pathOnly = (path: string) => path.split(/[?#]/, 1)[0] ?? path;

/** The host that owns an internal destination. A selected person belongs to the dashboard. */
export function ownerOf(full: string): HostRole {
  const path = pathOnly(full);
  if (path === "/docs" || path.startsWith("/docs/")) return "docs";
  if (/^\/apps\/gameday(?:\/|$)/.test(path)) return "gameday";
  if (/^\/apps\/sharpening(?:\/|$)/.test(path) || /^\/s\//i.test(path))
    return "sharpening";
  if (path === "/profile")
    return new URL(full, `https://${APEX}`).searchParams.get("id")
      ? "admin"
      : "player";
  if (/^\/apps\/player(?:\/|$)/.test(path)) return "player";
  if (path === "/apps") return "home";
  if (path === "/signin") return "auth";
  if (path === "/go") return "go";
  if (
    path === "/dashboard" ||
    /^\/(?:sessions|hollows|requests|settings|profiles|teams|games|players|league|rules|labels|events|platform|setup)(?:\/|$)/.test(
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
  url.hostname = role === "apex" ? root : `${SUBDOMAINS[role]}.${root}`;
  return url.origin;
}

/** The original app origin, shared by old home-screen installs and their local data. */
export function legacyAppOrigin(
  origin: string,
  role: HostRole,
): string | undefined {
  const url = new URL(origin);
  const mode = hostMode(url.hostname);
  if (mode === "single" || !LEGACY_APP_HOSTS.some((legacy) => legacy === role))
    return undefined;
  url.hostname = `${role}.${rootOf(mode)}`;
  return url.origin;
}

/** The redirect URI for a sign-in asked on `origin`: always the auth host's callback, or the one origin in single-host mode. The host comes from the fixed table, never from the request. */
export function callbackUrl(origin: string): string {
  return `${originOf(origin, "auth")}/auth/callback`;
}

/** The public address of an internal path, with its query and fragment kept. Single-host mode stays relative. A host that does not serve its own pages (not in `hosts`) leaves its paths on the apex. */
export function publicUrl(
  full: string,
  origin: string,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
): string {
  if (hostMode(new URL(origin).hostname) === "single") return full;
  const path = pathOnly(full);
  const rest = full.slice(path.length);
  const role = ownerOf(full);
  if (!hosts.has(role)) return `${originOf(origin, "apex")}${full}`;
  const root = HOST_ROOT[role];
  const local = root && path === root ? "/" : path;
  const sub = root ? path.slice(root.length) : "";
  if (role === "docs") {
    // Guide screenshots are shared static assets at the same path on every host.
    const shown = path.startsWith("/docs/img/") ? path : sub || "/";
    return `${originOf(origin, role)}${shown}${rest}`;
  }
  const shown = role === "gameday" && GAME_ID.test(sub) ? sub : local;
  return `${originOf(origin, role)}${shown}${rest}`;
}

/** An app's old path on the apex (`/apps/<app>/...`): the role that owns it once it serves pages, else null. */
export function legacyAppRole(path: string): HostRole | null {
  if (!pathOnly(path).startsWith("/apps/")) return null;
  const role = ownerOf(path);
  return role === "apex" ? null : role;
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

/** The address an app opens at, in one server when `guild` is given. Apps are served where `publicUrl` puts them; when an app moves to its own host, this is the one place that follows. */
export function appUrl(route: string, origin: string, guild?: string): string {
  return publicUrl(guild ? `${route}?guild=${guild}` : route, origin);
}

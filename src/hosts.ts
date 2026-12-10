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
  | "sharpening";

const APEX = "sharpen.here";
const DEV_APEX = "sharpen.localhost";

const SUBDOMAINS: Record<Exclude<HostRole, "apex">, string> = {
  go: "go",
  auth: "auth",
  home: "home",
  admin: "admin",
  gameday: "gameday",
  player: "player",
  sharpening: "sharpening",
};

export function hostMode(hostname: string): HostMode {
  const host = hostname.toLowerCase();
  if (host === APEX || host.endsWith(`.${APEX}`)) return "production";
  if (host === DEV_APEX || host.endsWith(`.${DEV_APEX}`)) return "dev";
  return "single";
}

const rootOf = (mode: HostMode) => (mode === "dev" ? DEV_APEX : APEX);

/** The role a host plays. Single-host mode is always the apex; a name nobody owns is null. */
export function hostRole(hostname: string): HostRole | null {
  const mode = hostMode(hostname);
  if (mode === "single") return "apex";
  const host = hostname.toLowerCase();
  const root = rootOf(mode);
  if (host === root) return "apex";
  const label = host.slice(0, -root.length - 1);
  const role = (Object.keys(SUBDOMAINS) as (keyof typeof SUBDOMAINS)[]).find(
    (key) => SUBDOMAINS[key] === label,
  );
  return role ?? null;
}

/** Hosts that serve their own pages. Every other host sends its pages to the apex. */
export const PAGE_HOSTS: ReadonlySet<HostRole> = new Set<HostRole>(["apex"]);

/** Hosts that run their own OAuth callback. */
const OAUTH_HOSTS: ReadonlySet<HostRole> = new Set<HostRole>([
  "apex",
  "auth",
  "gameday",
  "player",
  "sharpening",
]);
export const oauthHost = (role: HostRole) => OAUTH_HOSTS.has(role);

/** The Domain of the session cookie, or undefined where the cookie stays host-only. */
export function cookieDomain(hostname: string): string | undefined {
  const mode = hostMode(hostname);
  return mode === "single" ? undefined : rootOf(mode);
}

/** The internal path each host's root and sub-paths stand for. */
const HOST_ROOT: Partial<Record<HostRole, string>> = {
  auth: "/signin",
  home: "/apps",
  admin: "/dashboard",
  gameday: "/apps/gameday",
  player: "/profile",
  sharpening: "/apps/sharpening",
};

/** Root-level names every host serves itself, never a game id. */
const SHARED_PATHS =
  /^\/(?:health|terms|privacy|bot|signin|emojis|interactions|access\.css|icon\.svg|activity\.js|discord\.js)$/;

/** The path the app serves for a public URL: a host-rooted path maps onto its app. */
export function internalPath(url: URL): string {
  const role = hostRole(url.hostname);
  const { pathname } = url;
  if (!role || role === "apex" || role === "go") return pathname;
  const root = HOST_ROOT[role];
  if (!root) return pathname;
  if (pathname === "/") return root;
  // Only Game Day has paths below its root; everything else keeps its own path.
  if (
    role === "gameday" &&
    /^\/[A-Za-z0-9_-]{1,100}$/.test(pathname) &&
    !SHARED_PATHS.test(pathname)
  )
    return `${root}${pathname}`;
  return pathname;
}

/** The host that owns an internal path. */
export function ownerOf(path: string): HostRole {
  if (/^\/apps\/gameday(?:\/|$)/.test(path)) return "gameday";
  if (/^\/apps\/sharpening(?:\/|$)/.test(path) || /^\/s\//i.test(path))
    return "sharpening";
  if (path === "/profile") return "player";
  if (path === "/apps") return "home";
  if (path === "/signin") return "auth";
  if (/^\/(?:go)(?:\/|$)/.test(path)) return "go";
  if (
    path === "/dashboard" ||
    /^\/(?:sessions|hollows|requests|settings|profiles|teams|games|players|league|labels|events|platform|setup)(?:\/|$)/.test(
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

/** The public address of an internal path. Single-host mode stays relative. Until a host serves its own pages, its paths live on the apex. */
export function publicUrl(path: string, origin: string): string {
  if (hostMode(new URL(origin).hostname) === "single") return path;
  const role = ownerOf(path);
  if (!PAGE_HOSTS.has(role)) return `${originOf(origin, "apex")}${path}`;
  const root = HOST_ROOT[role];
  if (root && path === root) return `${originOf(origin, role)}/`;
  if (role === "gameday")
    return `${originOf(origin, role)}${path.slice(root?.length ?? 0)}`;
  return `${originOf(origin, role)}${path}`;
}

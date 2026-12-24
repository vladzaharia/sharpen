import { DELETE_ACCOUNT } from "./core/app-head";
import { nativeClient } from "./core/native-client";
import { HOME_ME, movedProfile, playerPaths } from "./core/player-paths.ts";
import { hostRole, originOf, ownerOf, publicUrl } from "./hosts";
import certificates from "./native-certificates.json" with { type: "json" };
import { CANONICAL_ORIGIN } from "./origin";

// The package names and public signing certificates must match the distributed
// apps. A different app (including a local debug build) must not own a callback.
const products = {
  stride: {
    role: "player",
    root: "/apps/player",
    fingerprint: certificates.stride,
  },
  rally: {
    role: "gameday",
    root: "/apps/gameday",
    fingerprint: certificates.rally,
  },
} as const;
export type NativeApp = keyof typeof products;
export function nativeApp(value: string | null): value is NativeApp {
  return value === "stride" || value === "rally";
}

/** The app whose web view is served on a host: the player host is Stride's, the game day host is Rally's. */
export function nativeAppAt(hostname: string): NativeApp | null {
  const role = hostRole(hostname);
  return (
    (Object.keys(products) as NativeApp[]).find(
      (app) => products[app].role === role,
    ) ?? null
  );
}

export function nativeDestination(app: NativeApp, path: string | null) {
  if (!path || !URL.canParse(path, CANONICAL_ORIGIN)) return null;
  const { root, role } = products[app];
  const parsed = new URL(path, CANONICAL_ORIGIN);
  if (parsed.searchParams.has("legacyInstall")) return null;
  // My profile, at any address it has had, is a page of Stride's own.
  const own =
    parsed.pathname === HOME_ME ||
    (parsed.pathname === "/profile" && !parsed.searchParams.has("id"))
      ? playerPaths.me + parsed.search
      : movedProfile(parsed.pathname + parsed.search)?.replace(
          HOME_ME,
          playerPaths.me,
        );
  if (own && app === "stride") return own;
  if (parsed.pathname === "/go" || parsed.pathname === "/apps") {
    const scope = new URLSearchParams();
    for (const name of ["guild", "sig"]) {
      const value = parsed.searchParams.get(name);
      if (value) scope.set(name, value);
    }
    return scope.size ? `${root}?${scope}` : root;
  }
  return ownerOf(path) === role ? path : null;
}

/** The generic Account and My apps entry points don’t know which icon
 * launched them. Keep a validated server scope when returning to that app. */
export function accountReturn(next: string, request: Request) {
  const client = nativeClient(request.headers.get("User-Agent") ?? "");
  if (!client) return next;
  const app = client.product === "Rally" ? "rally" : "stride";
  return nativeDestination(app, next) ?? products[app].root;
}

/** Installed sign-in sheets accept a destination inside their own product only. */
export function deletionReturn(request: Request) {
  const root = accountReturn("/apps", request);
  return root === "/apps" ? DELETE_ACCOUNT : `${root}?delete=account`;
}

export function nativeCallback(
  app: NativeApp,
  origin: string,
  state: string,
  result: { code: string } | { error: "cancelled" | "failed" },
) {
  // The destination is always on the app's verified host. The path back to
  // the game stays on the server until the proof has been checked.
  const root = publicUrl(products[app].root, origin);
  const url = new URL("/native/callback", new URL(root, origin));
  url.search = new URLSearchParams({ ...result, state }).toString();
  return new Response(null, {
    status: 302,
    headers: { Location: url.href, "Cache-Control": "no-store" },
  });
}

export function nativeDocument(url: URL) {
  const { pathname } = url;
  if (
    pathname !== "/.well-known/apple-app-site-association" &&
    pathname !== "/.well-known/assetlinks.json" &&
    pathname !== "/native/callback" &&
    pathname !== "/native/updates"
  )
    return null;
  const app = (["stride", "rally"] as const).find(
    (name) => url.origin === originOf(CANONICAL_ORIGIN, products[name].role),
  );
  if (!app) return new Response("Not found", { status: 404 });
  const { root, fingerprint } = products[app];
  const bundle = `here.sharpen.${app}`;
  const apple = `${certificates.appleTeam}.${bundle}`;
  if (pathname === "/.well-known/assetlinks.json") {
    return Response.json([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: bundle,
          sha256_cert_fingerprints: [fingerprint],
        },
      },
    ]);
  }
  if (pathname === "/.well-known/apple-app-site-association") {
    const paths = [
      "/native/callback",
      "/",
      root,
      `${root}/*`,
      app === "stride" ? "/profile" : "/????????-????-????-????-????????????",
    ];
    return Response.json({
      webcredentials: { apps: [apple] },
      applinks: {
        details: [
          {
            appIDs: [apple],
            components: [
              // Require a value. Apple matches absent query items as empty
              // strings, so "*" alone excludes every universal link.
              { "?": { frame_id: "?*" }, exclude: true },
              { "?": { legacyInstall: "?*" }, exclude: true },
              { "/": "/profile", "?": { id: "?*" }, exclude: true },
              ...paths.map((path) => ({ "/": path })),
            ],
          },
        ],
      },
    });
  }
  // An ordinary browser can't redeem a code. Never echo it or send the
  // query to a second origin, scripts, tracking pixels or a cache.
  const title = app === "stride" ? "Stride" : "Rally";
  return new Response(
    pathname === "/native/callback"
      ? `Return to ${title} to sign in again.`
      : `Open ${title} to check for updates.`,
    {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

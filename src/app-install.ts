import { runStep } from "../packages/ui/src/poster-shape";
import {
  installFor,
  PINNED_ACCOUNT,
  PINNED_HOME,
  PRODUCT_NAMES,
  productForHost,
  productHead,
} from "./core/app-head";
import type { Product } from "./core/app-names";
import { APPS } from "./core/apps";
import { readWorn } from "./core/theme";
import {
  hostMode,
  hostRole,
  internalPath,
  legacyAppRole,
  ownerOf,
} from "./hosts";
import { pageLook } from "./shell/look";
import { placeBeside, waitHead } from "./shell/place-names";
import { themeLink } from "./shell/theme-sheet";
import { volumeOf } from "./shell/volume";
import { dashboardPage } from "./web-routes";

/** Public manifest and tab icon lifetime. Session pages keep no-store. */
export const MANIFEST_CACHE = "public, max-age=3600";
type InstalledApp = {
  id: Product;
  route: string;
  install: ReturnType<typeof installFor>;
};
/** Home and Auth can be pinned without being added to anyone’s app grants. */
export const INSTALLABLE: InstalledApp[] = [
  ...APPS,
  { id: "launcher", route: PINNED_HOME, install: installFor("launcher") },
  { id: "auth", route: PINNED_ACCOUNT, install: installFor("auth") },
];
const MANIFEST = /^\/apps\/([a-z]+)\/manifest\.webmanifest$/;

export function appManifest(
  { id, route, install }: InstalledApp,
  hosted = false,
) {
  const root = hosted ? "/" : route;
  const icon = (file: string, sizes: string, purpose: string) => ({
    src: `${install.icons}/${file}`,
    sizes,
    type: "image/png",
    purpose,
  });
  return {
    id: root,
    name: install.name,
    short_name: install.shortName,
    start_url: id === "launcher" ? `${root}?from=app` : root,
    scope: root,
    // An incoming link must navigate even when the window is already open.
    launch_handler: { client_mode: "navigate-existing" },
    // The standard fallback for fullscreen is standalone.
    display: "fullscreen",
    theme_color: install.themeColor,
    background_color: install.backgroundColor,
    icons: [
      icon("192.png", "192x192", "any"),
      icon("512.png", "512x512", "any"),
      icon("512-maskable.png", "512x512", "maskable"),
    ],
  };
}

export async function appInstallRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  const split = hostMode(url.hostname) !== "single";
  const role = hostRole(url.hostname);
  const product = productForHost(role);
  // Some clients ask for a conventional root icon without reading the page.
  if (
    url.pathname === "/favicon.ico" ||
    url.pathname === "/apple-touch-icon.png" ||
    url.pathname === "/apple-touch-icon-precomposed.png"
  ) {
    const file = url.pathname === "/favicon.ico" ? "favicon.ico" : "180.png";
    const source = new URL(`/app-icons/${product ?? "launcher"}/${file}`, url);
    const asset = await env.ASSETS.fetch(new Request(source));
    if (!asset.ok) return asset;
    const icon = new Response(asset.body, asset);
    icon.headers.set("Cache-Control", MANIFEST_CACHE);
    return icon;
  }
  const hosted = url.pathname === "/manifest.webmanifest";
  const scoped = MANIFEST.exec(url.pathname)?.[1];
  if (hosted || scoped) {
    const app = INSTALLABLE.find(
      ({ id }) => id === (hosted ? product : scoped),
    );
    // Only the three original apex installs retain path-based manifests on split hosts.
    if (
      !app ||
      (!hosted && split && (role !== "apex" || !legacyAppRole(app.route)))
    )
      return Response.json({ error: "Not found." }, { status: 404 });
    return Response.json(appManifest(app, hosted), {
      headers: {
        "Content-Type": "application/manifest+json",
        "Cache-Control": MANIFEST_CACHE,
      },
    });
  }
  const path =
    !split && url.pathname === PINNED_HOME ? "/apps" : internalPath(url);
  if (!dashboardPage(path)) return null;
  const id = productForHost(ownerOf(path + url.search));
  if (!id) return null;
  const framed =
    url.searchParams.has("frame_id") ||
    request.headers.get("Sec-Fetch-Dest") === "iframe";
  return appDocument(env, request, id, framed ? undefined : product === id);
}

/** What a page says about its look before a style or a script is read. */
export function paintFirst(
  rewriter: HTMLRewriter,
  { attributes }: ReturnType<typeof pageLook>,
) {
  return rewriter
    .on("html", {
      element(root) {
        for (const [name, value] of Object.entries(attributes))
          root.setAttribute(name, value);
        // A page just drawn keeps the server's day; a kept one does not.
        root.setAttribute("data-drawn", String(Date.now()));
      },
    })
    .on('meta[name="color-scheme"]', {
      element(meta) {
        meta.setAttribute("content", attributes["data-scheme"] ?? "dark");
      },
    });
}

/** Render the app head only after the caller has admitted the route. */
export async function appDocument(
  env: Env,
  request: Request,
  id: Product,
  hosted?: boolean,
) {
  const url = new URL(request.url);
  const path = internalPath(url) + url.search;
  const [name, paint] = waitHead(id, path);
  const look = pageLook(id, volumeOf(id, path), readWorn(request));
  const { ground } = look;
  const page = await env.ASSETS.fetch(new Request(new URL("/index.html", url)));
  return paintFirst(new HTMLRewriter(), look)
    .on(
      'link[rel="icon"], link[rel="apple-touch-icon"], meta[name="theme-color"]',
      {
        element(tag) {
          tag.remove();
        },
      },
    )
    .on(".pending__slab", {
      element(slab) {
        slab.setAttribute("data-paint", paint);
      },
    })
    .on(".pending__name", {
      element(waiting) {
        waiting.setAttribute("data-run", String(runStep(name)));
        if (placeBeside(id, path)) waiting.setAttribute("data-beside", "");
        waiting.setInnerContent(name);
      },
    })
    .on("title", {
      element(title) {
        title.before(
          `<meta name="theme-color" content="${ground}">${productHead(id, hosted)}${themeLink(look.attributes["data-worn"])}`,
          { html: true },
        );
        title.setInnerContent(PRODUCT_NAMES[id]);
      },
    })
    .transform(page);
}

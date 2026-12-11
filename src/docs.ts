import docs from "../web/generated/docs.json";
import { appUrl, authUrl, publicUrl } from "./hosts";
import { CANONICAL_ORIGIN } from "./origin";

/** The app each `{{host:<app>}}` token in a guide opens. A guide never names a host: the Worker fills it for the origin that asked. */
const APP_ROUTES = {
  admin: "/dashboard",
  gameday: "/apps/gameday",
  player: "/apps/player",
  sharpening: "/apps/sharpening",
} as const;

export type DocsApp = keyof typeof APP_ROUTES;
export const DOCS_APPS = Object.keys(APP_ROUTES) as DocsApp[];

/** Where each link token in the guides points for `origin`: sign-in on the auth host, each app on the host that serves it. This is the one place the guides' links follow when an app moves. */
export function docsLinks(origin: string): Record<string, string> {
  const links: Record<string, string> = {
    "{{signin}}": authUrl(origin, "/apps"),
  };
  for (const app of DOCS_APPS)
    links[`{{host:${app}}}`] = appUrl(APP_ROUTES[app], origin);
  return links;
}

const attr = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** The hashes of the one inline style and one inline script of the guide at `path`, or null when there is none. */
export function docsHashes(
  path: string,
): { script: string; style: string } | null {
  const csp: Record<string, { script: string; style: string }> = docs.csp;
  return Object.hasOwn(csp, path) ? (csp[path] ?? null) : null;
}

/** The guide at `path`, with its install and app links filled for `origin`, or null when there is none. */
export function docsHtml(
  path: string,
  origin: string,
  install: string,
): string | null {
  const pages: Record<string, string> = docs.pages;
  const html = Object.hasOwn(pages, path) ? pages[path] : undefined;
  if (html === undefined) return null;
  const fill: Record<string, string> = {
    "{{install}}": install,
    ...docsLinks(origin),
  };
  return html.replace(/\{\{(?:install|signin|host:\w+)\}\}/g, (token) =>
    attr(fill[token] ?? token),
  );
}

/** Only the published guides belong to this host's sitemap. */
export function docsSitemap() {
  const entries = docs.index.map(
    (path) => `<url><loc>${publicUrl(path, CANONICAL_ORIGIN)}</loc></url>`,
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>`,
    { headers: { "Content-Type": "application/xml; charset=utf-8" } },
  );
}

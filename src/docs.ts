import docs from "../web/generated/docs.json";
import { authUrl, publicUrl } from "./hosts";
import { CANONICAL_ORIGIN } from "./origin";

const attr = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** The hashes of the one inline style and one inline script of the guide at `path`, or null when there is none. */
export function docsHashes(
  path: string,
): { script: string; style: string } | null {
  const csp: Record<string, { script: string; style: string }> = docs.csp;
  return Object.hasOwn(csp, path) ? (csp[path] ?? null) : null;
}

/** Fill a guide’s public install and sign-in links for the requesting origin. */
export function docsHtml(
  path: string,
  origin: string,
  install: string,
): string | null {
  const pages: Record<string, string> = docs.pages;
  const html = Object.hasOwn(pages, path) ? pages[path] : undefined;
  if (html === undefined) return null;
  return html
    .replaceAll("{{install}}", () => attr(install))
    .replaceAll("{{signin}}", () => attr(authUrl(origin, "/apps")));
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

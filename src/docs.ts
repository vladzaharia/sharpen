import docs from "../web/generated/docs.json";
import type { PageHashes } from "./core/content-policy";
import { authUrl, publicUrl } from "./hosts";
import { CANONICAL_ORIGIN } from "./origin";

const attr = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** Only the example guides admit the verified scripts and shared styles. */
export function docsHashes(path: string): PageHashes | null {
  const csp: Record<string, PageHashes> = docs.csp;
  return Object.hasOwn(csp, path) ? (csp[path] ?? null) : null;
}

/** What the guides’ search reads beside the links of the page. */
export const docsSearch = (origin: string) =>
  Response.json(
    docs.search.guides.map(({ path: page, ...guide }) => ({
      href: publicUrl(page, origin),
      ...guide,
    })),
  );

/** Serve what the guides’ search reads, and their packaged resources, on their own host. */
export async function docsResource(
  path: string,
  origin: string,
  assets: Fetcher,
): Promise<Response | null> {
  const download = [docs.archive, docs.starter, docs.tags].find(
    (item) => item.path === path,
  );
  if (download) {
    const asset = await assets.fetch(
      new Request(new URL(download.src, origin)),
    );
    // Missing files can fall back to the app's HTML on a preview server.
    if (
      asset.status !== 200 ||
      !asset.body ||
      asset.headers.get("Content-Type")?.startsWith("text/html")
    ) {
      await asset.body?.cancel();
      return new Response(null, { status: 502 });
    }
    return new Response(asset.body, {
      headers: {
        "Content-Type":
          download === docs.tags
            ? "application/pdf"
            : download === docs.archive
              ? "application/gzip"
              : "application/zip",
        "Content-Disposition": `${download === docs.tags ? "inline" : "attachment"}; filename="${download.name}"`,
        "Content-Digest": `sha-256=:${download.digest}:`,
      },
    });
  }
  if (path === docs.search.path) return docsSearch(origin);
  const files: Record<string, string> = docs.files;
  const file = Object.hasOwn(files, path) ? files[path] : undefined;
  if (file === undefined) return null;
  const content = file.replaceAll(
    publicUrl("/docs", CANONICAL_ORIGIN),
    new URL(publicUrl("/docs/", origin), origin).href,
  );
  const type = path.endsWith(".md") ? "text/markdown" : "text/plain";
  return new Response(content, {
    headers: { "Content-Type": `${type}; charset=utf-8` },
  });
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

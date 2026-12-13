import docs from "../web/generated/docs.json";
import { authUrl, publicUrl } from "./hosts";
import { CANONICAL_ORIGIN } from "./origin";

const attr = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

type Hashes = { script: string; style: string; bundle?: string };

/** The optional extra script is the verified example bundle on that guide only. */
export function docsHashes(path: string): Hashes | null {
  const csp: Record<string, Hashes> = docs.csp;
  return Object.hasOwn(csp, path) ? (csp[path] ?? null) : null;
}

/** Expose only the resources packaged with the component guide, on its own host. */
export function docsResource(path: string, origin: string): Response | null {
  const { archive } = docs;
  if (path === archive.path) {
    const bytes = Uint8Array.from(atob(archive.content), (char) =>
      char.charCodeAt(0),
    );
    return new Response(bytes, {
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${archive.name}"`,
        "Content-Digest": `sha-256=:${archive.digest}:`,
      },
    });
  }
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

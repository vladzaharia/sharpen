import { paintFirst } from "./app-install";
import {
  guideId,
  publicRinkPath,
  RINK_GUIDES,
  type RinkGuideId,
  rinkGuide,
} from "./core/rink-guides";
import { readWorn } from "./core/theme";
import { internalPath, publicUrl } from "./hosts";
import { CANONICAL_ORIGIN } from "./origin";
import { pageLook } from "./shell/look";
import { themeLink } from "./shell/theme-sheet";
import { volumeOf } from "./shell/volume";

/** The front of a rink: the same picture as in its guide. */
export const rinkFront = (id: RinkGuideId) =>
  `/rink-media/${id}.${id === "iceplex" ? "webp" : "svg"}`;
/** Made by scripts/rink-cards.mjs. */
export const rinkCard = (id: RinkGuideId) => `/rink-cards/${id}.jpg`;

/** What a browser without scripts shows: an address to copy, a number to call. */
function plain(
  id: RinkGuideId | null,
  href: (slug?: RinkGuideId) => string,
  signIn: string,
) {
  const guide = id ? rinkGuide(id) : null;
  const body = guide
    ? `<address>${guide.address.replace(/ (\d{5})$/, "\u00a0$1")}</address><p>${guide.checkIn}</p><div class="rink-plain__acts"><a class="button button--primary button--big" href="tel:${guide.phone}">Call</a><a class="button button--default button--big" href="${href()}">All rinks</a></div><figure><img src="${rinkFront(guide.id)}" alt="">${guide.id === "iceplex" ? `<figcaption>${PHOTO}</figcaption>` : ""}</figure>`
    : `<ul>${RINK_GUIDES.map((g) => `<li><a href="${href(g.id)}"><b>${g.name}</b><span>${g.address}</span></a></li>`).join("")}</ul>`;
  const name = guide ? guide.name : "Rink guides";
  return `<link rel="stylesheet" href="/entry/rink.css"><div class="rink-plain"><header><img src="/app-icons/launcher/ink.svg" alt="">Sharpen<a href="${signIn}">Sign in</a></header><main><h1><span>${name}</span></h1>${body}</main></div>`;
}
const PHOTO =
  '<a href="https://commons.wikimedia.org/wiki/File:Kraken_Community_Iceplex_east_entrance,_Sept._2021.jpg">SounderBruce</a> · September 2021 · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>';

/** A public guide is safe to open from an ice listing or a shared link.
 * Only the signed game route reads a team's posting. Even a link preview
 * or a browser without JavaScript gets the venue and contact information. */
export async function rinkPage(
  request: Request,
  assets: Fetcher,
  /** Where "Add to Discord" leads. */
  install?: string,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = internalPath(url).replace(/\/+$/, "");
  const id = guideId(path.slice("/rinks/".length));
  // No such rink: the caller draws the page that says so.
  if (path !== publicRinkPath(id)) return null;
  if (url.searchParams.get("section") === "arrival") {
    url.searchParams.set("section", "getting-here");
    return Response.redirect(
      new URL(publicUrl(path + url.search, url.origin), url).href,
      301,
    );
  }
  const guide = id ? rinkGuide(id) : null;
  const title = `${guide ? guide.name : "Rink guides"} · Sharpen`;
  const page = await assets.fetch(new Request(new URL("/index.html", url)));
  if (!page.ok) return page;
  const href = (slug?: typeof id) =>
    publicUrl(publicRinkPath(slug), url.origin);
  const share = guide
    ? `<meta property="og:type" content="website"><meta property="og:site_name" content="Sharpen"><meta property="og:description" content="${guide.address}"><meta property="og:url" content="${href(id)}"><meta property="og:image" content="${new URL(rinkCard(guide.id), url.origin).href}"><meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${guide.name}"><meta name="twitter:card" content="summary_large_image">`
    : "";
  // Without an account the guides are Sharpen's own.
  const look = pageLook(
    "launcher",
    volumeOf("launcher", path),
    readWorn(request),
    null,
  );
  const painted = paintFirst(new HTMLRewriter(), look)
    .on("html", {
      element(root) {
        root.setAttribute("data-rinks", id ? "one" : "");
      },
    })
    .on('meta[name="theme-color"]', {
      element(meta) {
        meta.setAttribute("content", look.ground);
      },
    })
    .on("title", {
      element(el) {
        el.setInnerContent(title);
      },
    })
    .on("head", {
      element(el) {
        el.append(
          `<link rel="canonical" href="${href(id)}"><meta property="og:title" content="${title}">${share}<meta name="description" content="${guide ? guide.address : "Seattle area hockey rinks, floor plans, parking and directions."}">${install ? `<meta name="install" content="${install.replaceAll("&", "&amp;")}">` : ""}${themeLink(look.attributes["data-worn"])}`,
          { html: true },
        );
      },
    })
    .on("noscript", {
      element(el) {
        el.setInnerContent(
          plain(id ?? null, href, publicUrl("/signin", url.origin)),
          {
            html: true,
          },
        );
      },
    })
    .transform(page);
  painted.headers.set("Cache-Control", "private, no-store");
  return painted;
}

/** The rink pages' own robots and sitemap, listed by their public addresses. */
export function rinkCrawlFile(path: string): Response | null {
  const at = (page: string) => publicUrl(page, CANONICAL_ORIGIN);
  if (path === "/rinks/robots.txt")
    return new Response(
      `User-agent: *\nAllow: /\n\nSitemap: ${at("/rinks/sitemap.xml")}\n`,
      { headers: { "Content-Type": "text/plain; charset=utf-8" } },
    );
  if (path !== "/rinks/sitemap.xml") return null;
  const pages = ["/rinks", ...RINK_GUIDES.map(({ id }) => publicRinkPath(id))];
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((page) => `<url><loc>${at(page)}</loc></url>`).join("\n")}\n</urlset>\n`,
    { headers: { "Content-Type": "application/xml; charset=utf-8" } },
  );
}

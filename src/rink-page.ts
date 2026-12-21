import {
  guideId,
  publicRinkPath,
  RINK_GUIDES,
  rinkGuide,
} from "./core/rink-guides";
import { publicUrl } from "./hosts";

/** A public guide is safe to open from an ice listing or a shared link.
 * Only the signed game route reads a team's posting. Even a link preview
 * or a browser without JavaScript gets the venue and contact information. */
export async function rinkPage(url: URL, assets: Fetcher) {
  const path = url.pathname.replace(/\/+$/, "");
  const id = guideId(path.slice("/rinks/".length));
  if (path !== publicRinkPath(id))
    return new Response("Rink not found", { status: 404 });
  const guide = id ? rinkGuide(id) : null;
  const title = guide ? `${guide.name} · Rink guide` : "Seattle rink guides";
  const page = await assets.fetch(new Request(new URL("/index.html", url)));
  if (!page.ok) return page;
  const href = (slug?: typeof id) =>
    publicUrl(publicRinkPath(slug), url.origin);
  return new HTMLRewriter()
    .on("title", {
      element(el) {
        el.setInnerContent(title);
      },
    })
    .on("head", {
      element(el) {
        el.append(
          `<link rel="canonical" href="${href(id)}"><meta property="og:title" content="${title}"><meta name="description" content="${guide ? guide.address : "Seattle area hockey rinks, floor plans, parking and directions."}">`,
          { html: true },
        );
      },
    })
    .on("noscript", {
      element(el) {
        const body = guide
          ? `<address>${guide.address}</address><p>${guide.checkIn}</p><a href="tel:${guide.phone}">Call rink</a><p><a href="${href()}">Seattle rink guides</a></p>`
          : `<ul>${RINK_GUIDES.map((g) => `<li><a href="${href(g.id)}">${g.name}</a> · ${g.address}</li>`).join("")}</ul>`;
        el.setInnerContent(`<main><h1>${title}</h1>${body}</main>`, {
          html: true,
        });
      },
    })
    .transform(page);
}

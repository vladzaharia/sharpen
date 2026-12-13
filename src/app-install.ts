import { APP_THEME, type AppId } from "./core/app-names";
import { APPS, type AppDefinition } from "./core/apps";
import { hostMode, hostRole, internalPath, ownerOf } from "./hosts";
import { dashboardPage } from "./web-routes";

/** The manifest keeps this lifetime: the response wrapper leaves a route that names its own cache policy. */
export const MANIFEST_CACHE = "public, max-age=3600";
/** The apps that pin to a home screen: the ones that name how. */
const INSTALLABLE = APPS.flatMap((app) =>
  app.install ? [{ ...app, install: app.install }] : [],
);
const MANIFEST = /^\/apps\/([a-z]+)\/manifest\.webmanifest$/;

/** The manifest of one app. Its scope is its route, which contains its start_url; on the app's own host (`hosted`) both are that host's root. */
export function appManifest(
  {
    route,
    install,
  }: Pick<AppDefinition, "route"> & {
    install: NonNullable<AppDefinition["install"]>;
  },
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
    start_url: root,
    scope: root,
    display: "standalone",
    theme_color: install.themeColor,
    background_color: install.backgroundColor,
    icons: [
      icon("192.png", "192x192", "any"),
      icon("512.png", "512x512", "any"),
      icon("512-maskable.png", "512x512", "maskable"),
    ],
  };
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The head lines iOS reads from the served document. */
function installHead({ install, id }: AppDefinition, hosted: boolean) {
  if (!install) return "";
  const name = escapeHtml(install.shortName);
  return [
    `<link rel="manifest" href="${hosted ? "/manifest.webmanifest" : `/apps/${id}/manifest.webmanifest`}">`,
    `<meta name="apple-mobile-web-app-title" content="${name}">`,
    `<meta name="mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`,
  ].join("");
}

const manifestResponse = (manifest: ReturnType<typeof appManifest>) =>
  new Response(JSON.stringify(manifest), {
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": MANIFEST_CACHE,
    },
  });

/**
 * The manifest of an app, and the SPA document for any path at or under an app's route with that
 * app's head. Null leaves every other request to the ordinary routes.
 */
export async function appInstallRoute(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  const split = hostMode(url.hostname) !== "single";
  const host = split
    ? INSTALLABLE.find(({ id }) => id === hostRole(url.hostname))
    : undefined;
  if (split && url.pathname === "/manifest.webmanifest") {
    if (!host) return Response.json({ error: "Not found." }, { status: 404 });
    return manifestResponse(appManifest(host, true));
  }
  const manifest = MANIFEST.exec(url.pathname);
  if (manifest) {
    const app = INSTALLABLE.find((candidate) => candidate.id === manifest[1]);
    if (!app) return Response.json({ error: "Not found." }, { status: 404 });
    return manifestResponse(appManifest(app));
  }
  const path = internalPath(url);
  const app =
    INSTALLABLE.find(
      ({ route }) => path === route || path.startsWith(`${route}/`),
    ) ??
    (dashboardPage(path) &&
      APPS.find(({ route }) => ownerOf(route) === ownerOf(path)));
  return app ? appDocument(env, url, app.id, host?.id === app.id) : null;
}

/** Render the app head only after the caller has admitted the route. */
export async function appDocument(
  env: Env,
  url: URL,
  id: AppId,
  hosted = false,
) {
  const app = APPS.find((item) => item.id === id);
  if (!app) return null;
  const page = await env.ASSETS.fetch(new Request(new URL("/index.html", url)));
  const icons = `/app-icons/${app.id}`;
  return new HTMLRewriter()
    .on(
      'link[rel="icon"], link[rel="apple-touch-icon"], meta[name="theme-color"]',
      {
        element(tag) {
          tag.remove();
        },
      },
    )
    .on("title", {
      element(title) {
        title.before(
          `<meta name="theme-color" content="${app.install?.themeColor ?? APP_THEME}">` +
            `<link rel="icon" type="image/png" sizes="16x16" href="${icons}/16.png">` +
            `<link rel="icon" type="image/png" sizes="32x32" href="${icons}/32.png">` +
            `<link rel="icon" type="image/svg+xml" sizes="any" href="${icons}/favicon.svg">` +
            `<link rel="apple-touch-icon" sizes="180x180" href="${icons}/180.png">` +
            installHead(app, hosted),
          { html: true },
        );
        title.setInnerContent(app.name);
      },
    })
    .transform(page);
}

import { APPS, type AppDefinition } from "./core/apps";

/** The manifest keeps this lifetime: the response wrapper leaves a route that names its own cache policy. */
export const MANIFEST_CACHE = "public, max-age=3600";
/** The apps that pin to a home screen: the ones that name how. */
const INSTALLABLE = APPS.flatMap((app) =>
  app.install ? [{ ...app, install: app.install }] : [],
);
type Installable = (typeof INSTALLABLE)[number];
const MANIFEST = /^\/apps\/([a-z]+)\/manifest\.webmanifest$/;

/** The manifest of one app. Its scope is its route, which contains its start_url. */
export function appManifest({
  route,
  install,
}: Pick<AppDefinition, "route"> & {
  install: NonNullable<AppDefinition["install"]>;
}) {
  const icon = (file: string, sizes: string, purpose: string) => ({
    src: `${install.icons}/${file}`,
    sizes,
    type: "image/png",
    purpose,
  });
  return {
    id: route,
    name: install.name,
    short_name: install.shortName,
    start_url: route,
    scope: route,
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
function installHead(app: Installable) {
  const { install, id } = app;
  const name = escapeHtml(install.shortName);
  return [
    `<link rel="manifest" href="/apps/${id}/manifest.webmanifest">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${install.icons}/180.png">`,
    `<meta name="apple-mobile-web-app-title" content="${name}">`,
    `<meta name="mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`,
  ].join("");
}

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
  const manifest = MANIFEST.exec(url.pathname);
  if (manifest) {
    const app = INSTALLABLE.find((candidate) => candidate.id === manifest[1]);
    if (!app) return Response.json({ error: "Not found." }, { status: 404 });
    return new Response(JSON.stringify(appManifest(app)), {
      headers: {
        "Content-Type": "application/manifest+json",
        "Cache-Control": MANIFEST_CACHE,
      },
    });
  }
  const app = INSTALLABLE.find(
    ({ route }) =>
      url.pathname === route || url.pathname.startsWith(`${route}/`),
  );
  if (!app) return null;
  const page = await env.ASSETS.fetch(new Request(new URL("/index.html", url)));
  return new HTMLRewriter()
    .on("title", {
      element(title) {
        title.before(installHead(app), { html: true });
        title.setInnerContent(app.install.name);
      },
    })
    .transform(page);
}

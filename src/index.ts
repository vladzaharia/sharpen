import icon from "../assets/icon.svg?raw";
import accessStyles from "../web/access-styles";
import discordScript from "../web/discord.js?raw";
import emojiScript from "../web/emojis.js?raw";
import activity from "../web/generated/activity.js?raw";
import besideHashes from "../web/generated/beside-csp.json";
import botPage from "../web/generated/bot.html?raw";
import emojiPage from "../web/generated/emojis.html?raw";
import plusPage from "../web/generated/plus.html?raw";
import plusHashes from "../web/generated/plus-csp.json";
import privacy from "../web/generated/privacy.html?raw";
import sitePage from "../web/generated/site.html?raw";
import siteHashes from "../web/generated/site-csp.json";
import terms from "../web/generated/terms.html?raw";
import { hostApp, movedApp, workerPath } from "../web/offline/files";
import { activitySignIn } from "./accounts/activity";
import { clearEndedSoon } from "./accounts/cleanup";
import { emailStep } from "./accounts/email-routes";
import { markSession, startsSession } from "./accounts/marker";
import { afterPost, leavesHost } from "./accounts/moving";
import { bindNativeSession, nativeInProgress } from "./accounts/native";
import { accountRequestRoute } from "./accounts/request-routes";
import { accountsRoute } from "./accounts/routes";
import { ownMethods, selfAccountRoute } from "./accounts/self-routes";
import {
  carryRenewals,
  doubledSessions,
  heldSession,
  isDoubled,
  renewedCookies,
  type SignedIn,
} from "./accounts/session";
import { appGate } from "./app-gate";
import { appInstallRoute, MANIFEST_CACHE } from "./app-install";
import { landing, listApps } from "./apps";
import {
  accessPage,
  accessUnavailable,
  apiSession,
  authenticate,
  browserNavigation,
  chargeReads,
  forgetServers,
  GUILD_CHOICE_UNITS,
  HANDOFF_PATH,
  LookupsExceeded,
  loginSession,
  managedServers,
  postedForm,
  revokeSession,
  type ServerList,
  safeReturnPath,
  secretMatches,
  signInDestination,
  tooManyRequests,
  validJsonWrite,
  validOrigin,
} from "./auth";
import { signInHandoff } from "./auth-handoff";
import { readBody } from "./body-stream";
import {
  guildChoices,
  installUrl,
  setupReach,
  validateSlotChannel,
  validateSlotRole,
} from "./channel-permissions";
import { coachingRoute } from "./coaching-routes";
import { ACCESS_ERRORS, SLOT_CHANNEL_REFUSED, SLOT_ROLE_REFUSED } from "./copy";
import { PINNED_ACCOUNT } from "./core/app-head";
import { APP_NAMES } from "./core/app-names";
import {
  CONTENT_POLICY,
  DOCS_EXTRA,
  hashedPolicy,
  PAGE_HEADERS,
  type PageHashes,
} from "./core/content-policy";
import { chosen } from "./core/holidays";
import { MARKER_HEADER } from "./core/marker";
import { MINIMUM_BUILD, MINIMUM_BUILD_HEADER } from "./core/minimum-build";
import {
  CHANNEL_SLOTS,
  ROLE_SLOTS,
  SLOT_REGISTRY,
  type SlotId,
  stepOf,
} from "./core/module-registry";
import { nativeClient } from "./core/native-client";
import { stepEntries } from "./core/onboarding";
import { HOME_ME, movedProfile, playerPaths } from "./core/player-paths";
import {
  isSectionId,
  SECTION_REGISTRY,
  type SectionId,
  valueAt,
} from "./core/sections";
import {
  dateOf,
  holidayCookie,
  isTheme,
  readAppearance,
  readHolidayMark,
  readWorn,
  themeCookie,
} from "./core/theme";
import { creditRoute } from "./credits/routes";
import { verifyDiscordRequest } from "./discord";
import { discordEvent } from "./discord/events";
import { outsideServer, refuse, says } from "./discord/refusals";
import { webUrl, withWebOrigin } from "./discord-layout";
import { privateMessage, privateReply } from "./discord-ui";
import type { Env } from "./env";
import { connectEquipment } from "./equipment-controls";
import { fault } from "./fault";
import { gamedayBenchRoute } from "./gameday-bench-routes";
import { HOLLOW_CATALOG, hollowImage } from "./hollows";
import { withHomeWeek } from "./home-week.ts";
import {
  aliasGuidesHost,
  authUrl,
  type HostRole,
  hostMode,
  hostRole,
  internalPath,
  legacyAppRole,
  loginReturnUrl,
  originOf,
  ownerOf,
  publicUrl,
} from "./hosts";
import { joinRequestRoute } from "./join-request-routes";
import { agendaRoute } from "./mobile/route";
import { InputError } from "./model";
import { accountReturn, nativeDocument } from "./native-apps";
import { CANONICAL_ORIGIN } from "./origin";
import { peopleAddress } from "./people/address";
import { platformRoute } from "./platform-routes";
import { playerActionRoute } from "./player-action-routes";
import { playerRoute } from "./player-routes";
import { drawingUnits, exampleInput } from "./post-example";
import { profileRoute } from "./profile-routes";
import { isInteraction, isSnowflake } from "./protocol";
import { PUBLIC_FILM, publicFilm } from "./public-film";
import { bodyText, isJsonRequest, jsonObject } from "./request-body";
import { rinkCrawlFile, rinkPage } from "./rink-page";
import { ownAccount, signedServer } from "./server-brand";
import { reportPeriod } from "./sharpening/report-period";

export { brandKey, signedServer } from "./server-brand";

import { todaysInteraction } from "./discord/old-ids";
import { botLines } from "./stick-puck/adapters/index";
import { rinkLimits } from "./stick-puck/packs/index";
import {
  type DoorEnv,
  doorPath,
  filmDoors,
} from "./team/coaching/places/doors";
import { dmGuild } from "./team/dm";
import { USER_AGENT } from "./team/league/feed";
import { IMAGE_EXTENSION } from "./team/league/images";
import { botLimits, sourceOf, unknownSourcesOff } from "./team/league/sources";
import {
  accessStyleNonce,
  accessThemeStyles,
  dashboardPage,
  errorPage,
  signedInPage,
  signInPage,
} from "./web-routes";

export { AskLedger } from "./ask-ledger";
export { EquipmentPool } from "./equipment";
export { Pictures } from "./pictures/render";
export { RinkFeed } from "./stick-puck/feed";
export { LeagueFeed } from "./team/league/feed";

import { errorControls } from "./workshop";

export { ReviewWorkshop } from "./review/workshop";
export { HoneCoordinator } from "./team/coaching/coordinator";
export { HoneRunner } from "./team/coaching/runner";
export { HoneSaver } from "./team/coaching/saver";
export { Workshop } from "./workshop";

/** The one response allowed to keep its own Content-Security-Policy; every other response gets the strict default. */
const ownPolicy = new WeakSet<Response>();

const currentHomepage = { html: sitePage, hashes: siteHashes };

/** `keep` names one path whose links stay on this host. */
function localLinks(page: Response, origin: string, keep = "") {
  if (hostMode(new URL(origin).hostname) !== "single")
    page = new HTMLRewriter()
      .on('a[href^="/"], link[rel="alternate"][href^="/docs/"]', {
        element(link) {
          const path = link.getAttribute("href");
          if (path && path !== keep && !path.startsWith("//"))
            link.setAttribute("href", publicUrl(path, origin));
        },
      })
      .transform(page);
  return page;
}

/** "Get the app" never stands inside the app, on any page served to it. */
function withoutGetTheApp(request: Request, page: Response) {
  if (
    !nativeClient(request.headers.get("User-Agent") ?? "") ||
    !page.headers.get("Content-Type")?.startsWith("text/html")
  )
    return page;
  return new HTMLRewriter()
    .on('footer a[href$="/docs/start/apps"]', {
      element(link) {
        link.remove();
      },
    })
    .transform(page);
}

/** The pages beside the guides carry the guides' head, so they fill the same links. */
function supportPage(
  env: Env,
  name: keyof typeof besideHashes,
  html: string,
  origin: string,
  status = 200,
  keep = "",
) {
  const attr = (value: string) =>
    value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return hashedPage(
    html
      .replaceAll("{{install}}", () =>
        attr(installUrl(env.DISCORD_APPLICATION_ID)),
      )
      .replaceAll("{{signin}}", () => attr(authUrl(origin, "/apps"))),
    besideHashes[name],
    origin,
    false,
    "",
    status,
    keep,
  );
}

/** Both public sites admit their own inline code by hash. Only their page links change with the host. */
function hashedPage(
  html: string,
  hashes: PageHashes,
  origin: string,
  preview = false,
  extra = "",
  status = 200,
  keep = "",
) {
  let page = new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...(preview ? { "X-Robots-Tag": "noindex" } : {}),
      "Content-Security-Policy": hashedPolicy(hashes, origin, extra),
    },
  });
  page = localLinks(page, origin, keep);
  ownPolicy.add(page);
  return page;
}

function marketingPage(
  env: Env,
  origin: string,
  { signedIn = false }: { signedIn?: boolean } = {},
) {
  const install = installUrl(env.DISCORD_APPLICATION_ID)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;");
  return hashedPage(
    withHomeWeek(currentHomepage.html)
      .replaceAll("{{install}}", install)
      .replaceAll("{{account-path}}", signedIn ? "/apps?from=app" : "/signin")
      .replaceAll("{{account-label}}", signedIn ? "My apps" : "Sign in"),
    currentHomepage.hashes,
    origin,
  );
}

const security = {
  "Content-Security-Policy": CONTENT_POLICY,
  ...PAGE_HEADERS,
};
const openSharpen = (origin: string, guildId?: string) => [
  {
    type: 1 as const,
    components: [
      {
        type: 2 as const,
        style: 5 as const,
        label: "Open Sharpen",
        url: withWebOrigin(origin, guildId, () => webUrl("/")),
      },
    ],
  },
];
/**
 * Checks in this server the channels and roles a section save adds, and answers the channel ids
 * that passed. Read outside the save's transaction: a value changed meanwhile may skip this check,
 * but only for a value that passed it when it was stored.
 */
async function verifySection(
  env: Env,
  guildId: string,
  section: SectionId,
  values: Record<string, unknown>,
  stored: Record<string, unknown>,
): Promise<string[]> {
  const verified: string[] = [];
  for (const field of SECTION_REGISTRY[section].fields) {
    const value = values[field.id];
    if (value === undefined || !field.slot) continue;
    const held = [
      valueAt(stored, field.path ?? `own.${section}.${field.id}`),
    ].flat();
    const added = [value]
      .flat()
      .filter((id) => id != null && id !== "" && !held.includes(id));
    if (!added.length) continue;
    if (
      field.kind === "channel" &&
      !(await validateSlotChannel(
        env.DISCORD_BOT_TOKEN,
        guildId,
        field.slot as SlotId,
        String(added[0]),
      ))
    )
      throw new InputError(SLOT_CHANNEL_REFUSED, field.id);
    if (
      field.kind !== "channel" &&
      (added.some((id) => typeof id !== "string") ||
        !(await validateSlotRole(
          env.DISCORD_BOT_TOKEN,
          guildId,
          added as string[],
        )))
    )
      throw new InputError(SLOT_ROLE_REFUSED, field.id);
    if (field.kind === "channel") verified.push(String(added[0]));
  }
  return verified;
}

/**
 * Host dispatch for top-level page requests. A page on the wrong host goes to the host that owns it; the apex keeps the marketing site and the old app paths. APIs, assets, framed requests (`frame_id`, iframes) and the health check are served as they are. One-origin hosts (127.0.0.1, workers.dev, the Activity proxy) never redirect.
 */
export function hostRedirect(request: Request, url: URL): Response | null {
  const role = hostRole(url.hostname);
  if (!role) return new Response("Not found", { status: 404 });
  if (aliasGuidesHost(url.hostname) && url.pathname !== "/health")
    return Response.redirect(
      `${originOf(url.origin, "docs")}${url.pathname}${url.search}`,
      301,
    );
  if (request.method !== "GET") return null;
  const path = internalPath(url);
  // Old bookmarks carry the drill and setup in the fragment. Never pass
  // arbitrary query parameters from the public guide into the app.
  if (/^\/docs\/training\/*$/.test(path)) {
    const target = publicUrl(`${playerPaths.hone}?section=library`, url.origin);
    return Response.redirect(new URL(target, url.origin).href, 302);
  }
  if (/^\/docs\/player\/sharpeners\/*$/.test(path)) {
    const target = publicUrl(`/docs/sharpeners${url.search}`, url.origin);
    return Response.redirect(new URL(target, url.origin).href, 301);
  }
  if (/^\/docs\/reference\/words\/*$/.test(path)) {
    const target = publicUrl(`/docs${url.search}`, url.origin);
    return Response.redirect(new URL(target, url.origin).href, 301);
  }
  const merged = /^\/docs\/discord\/hollows\/*$/.test(path)
    ? "/docs/discord/sharpening"
    : /^\/docs\/hone(\+|%2B)\/manager\/*$/i.test(path)
      ? "/docs/hone+"
      : null;
  if (merged) {
    const target = publicUrl(`${merged}${url.search}`, url.origin);
    return Response.redirect(new URL(target, url.origin).href, 301);
  }
  if (hostMode(url.hostname) === "single") return null;
  if (["docs", "rinks"].includes(ownerOf(url.pathname))) {
    const target = publicUrl(
      url.pathname.replace(/\/+$/, "") + url.search,
      url.origin,
    );
    return target === url.href ? null : Response.redirect(target, 301);
  }
  // The auth host is never framed: frame_id means nothing there.
  if (
    role !== "auth" &&
    (url.searchParams.has("frame_id") ||
      request.headers.get("Sec-Fetch-Dest") === "iframe")
  )
    return null;
  const here = (path: string, code = 302) =>
    Response.redirect(`${url.origin}${path}${url.search}`, code);
  const there = (to: HostRole, path: string, code = 302) =>
    Response.redirect(`${originOf(url.origin, to)}${path}${url.search}`, code);
  if (url.pathname === "/index.html") return here("/");
  if (url.pathname.startsWith("/auth/")) {
    if (url.pathname === "/auth/activity") return null;
    return role === "auth" ? null : there("auth", url.pathname);
  }
  if (url.pathname === "/signin")
    return role === "auth" ? null : there("auth", "/", 301);
  if (["/terms", "/privacy", "/bot"].includes(url.pathname))
    return role === "apex" ? null : there("apex", url.pathname, 301);
  // Old addresses of My profile reach its page in one hop, from whichever host is asked.
  const moved =
    path === "/profile" && !url.searchParams.has("id")
      ? (role === "player" ? playerPaths.me : HOME_ME) + url.search
      : movedProfile(path + url.search);
  if (moved) {
    const to = ownerOf(moved);
    // Apps pinned on the apex keep their own origin.
    const pinned = role === "apex" && legacyAppRole(url.pathname) === to;
    return Response.redirect(
      pinned ? `${url.origin}${moved}` : publicUrl(moved, url.origin),
      302,
    );
  }
  // A host's own long form goes to its root.
  if (
    (role === "admin" && url.pathname === "/dashboard") ||
    (role === "home" && url.pathname === "/apps")
  )
    return here("/", 301);
  if (path === "/go") return null;
  const owner = ownerOf(path + url.search);
  const page = path === "/apps" || owner === "admin" || dashboardPage(path);
  if (!page) return null;
  const people = peopleAddress(path, url.searchParams);
  if (people) return Response.redirect(`${url.origin}${people}`, 301);
  if (owner === role) return null;
  // Apps pinned on the apex keep their old paths; the client decides what to show.
  if (role === "apex" && legacyAppRole(path)) return null;
  // Final: the apex's dashboard paths and My apps, and an app id under /apps on home or admin. A path a host does not own, and a printed label, stay 302.
  const final =
    (role === "apex" && (owner === "admin" || path === "/apps")) ||
    ((role === "home" || role === "admin") && path.startsWith("/apps/"));
  return Response.redirect(
    publicUrl(`${path}${url.search}`, url.origin),
    final ? 301 : 302,
  );
}
const WORKER_FILE = /^\/sw-[a-z]+\.js$/;
/** Each host serves its own app's worker, revalidated every time so an update or the way out arrives. */
async function offlineWorker(url: URL, assets: Fetcher) {
  const app = hostApp(url.hostname);
  // An address that no longer has pages serves the script that removes its worker.
  const moved = movedApp(url.hostname);
  const source =
    moved && url.pathname === workerPath(moved)
      ? new URL("/sw-retire.js", url).href
      : app && url.pathname === workerPath(app) && url.href;
  const file = source && (await assets.fetch(source));
  if (!file || !/javascript/.test(file.headers.get("Content-Type") ?? ""))
    return new Response("Not found", { status: 404 });
  const response = new Response(file.body, file);
  response.headers.set("Content-Type", "text/javascript; charset=utf-8");
  response.headers.set("Cache-Control", "no-cache");
  return response;
}

/** The raster types `/hollow-images` passes on; anything that can carry script is not one. */
const HOLLOW_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];
/** The catalogue's pictures are thumbnails of a few kilobytes; this leaves ample room. */
const HOLLOW_IMAGE_MAX_BYTES = 1024 * 1024;
/** The contact the privacy and terms pages publish. Renew `Expires` within a year of each edit. */
const SECURITY_TXT =
  "Contact: mailto:support@sharpen.here\nExpires: 2027-12-01T00:00:00Z\n";
async function route(
  incoming: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(incoming.url);
  const role = hostRole(url.hostname);
  if (!role) return new Response("Not found", { status: 404 });
  if (url.pathname === "/discord/events")
    return role === "apex"
      ? discordEvent(incoming, env)
      : new Response("Not found", { status: 404 });
  if (WORKER_FILE.test(url.pathname)) return offlineWorker(url, env.ASSETS);
  if (PUBLIC_FILM.test(url.pathname) && /^(?:GET|HEAD)$/.test(incoming.method))
    return publicFilm(incoming, env.ASSETS);
  const request =
    incoming.method === "HEAD" && url.pathname !== HANDOFF_PATH
      ? new Request(incoming, { method: "GET" })
      : incoming;
  // Cookie renewals the read records for the copy go out with the response to the HEAD.
  if (request !== incoming) carryRenewals(request, incoming);
  const gated = await appGate(request, env, url);
  if (gated) return gated;
  // The go root, the home root and /go all run the one routing rule; ?from=app always shows My apps.
  if (
    request.method === "GET" &&
    !url.searchParams.has("frame_id") &&
    request.headers.get("Sec-Fetch-Dest") !== "iframe"
  ) {
    const page =
      url.pathname === "/go" ||
      (url.pathname === "/" &&
        (role === "go" ||
          (role === "home" && url.searchParams.get("from") !== "app")));
    const target = page && (await landing(request, env, "/go"));
    if (target) return Response.redirect(new URL(target, url).href, 302);
  }
  if (
    request.method === "GET" &&
    role === "apex" &&
    url.pathname === "/.well-known/security.txt"
  )
    return new Response(SECURITY_TXT, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  if (request.method === "GET") {
    const association = nativeDocument(url);
    if (association) return association;
  }
  const hosted = hostRedirect(request, url);
  if (hosted) return hosted;
  // The public guides and rinks have no session: nothing is written there, and no API answers.
  if (
    (role === "docs" || role === "rinks") &&
    ((request.method !== "GET" && request.method !== "HEAD") ||
      /^\/api(?:\/|$)/.test(url.pathname))
  )
    return new Response("Not found", { status: 404 });
  if (
    url.pathname === HANDOFF_PATH &&
    !url.search &&
    browserNavigation(request) &&
    (role === "auth" || hostMode(url.hostname) === "single")
  )
    return signInHandoff(request, env);
  if (request.method === "GET") {
    const path = internalPath(url);
    // Keep the generated guides and gallery out of Worker startup. Only
    // their own routes need to load these multi-megabyte modules.
    if (path === "/docs/sitemap.xml")
      return (await import("./docs")).docsSitemap();
    if (path === "/docs/robots.txt")
      return new Response(
        `User-agent: *\nAllow: /\n\nSitemap: ${publicUrl("/docs/sitemap.xml", CANONICAL_ORIGIN)}\n`,
        { headers: { "Content-Type": "text/plain; charset=utf-8" } },
      );
    const crawl = rinkCrawlFile(path);
    if (crawl) return crawl;
    if (url.pathname === "/robots.txt" || url.pathname === "/sitemap.xml")
      return env.ASSETS.fetch(request);
    if (ownerOf(path) === "docs") {
      const { docsHashes, docsHtml, docsResource } = await import("./docs");
      const resource = await docsResource(path, url.origin, env.ASSETS);
      if (resource) return resource;
      // A plus sign typed or pasted as %2B leads to the same page.
      const trimmed = path.replace(/\/+$/, "").replace(/%2B/gi, "+");
      const hashes = docsHashes(trimmed);
      if (hashes) {
        if (trimmed !== path)
          return Response.redirect(
            new URL(publicUrl(trimmed + url.search, url.origin), url).href,
            301,
          );
        const html = docsHtml(
          path,
          url.origin,
          installUrl(env.DISCORD_APPLICATION_ID),
        );
        if (html !== null) {
          const page = hashedPage(html, hashes, url.origin, false, DOCS_EXTRA);
          if (/^\/docs\/hone\+(\/|$)/.test(path))
            page.headers.set("X-Robots-Tag", "noindex");
          return page;
        }
      }
      if (/^\/docs\//.test(path) && browserNavigation(request))
        return accessPage(request, env, "guide", 404);
    }
  }
  // The rinks host answers every path but the shared ones and files with a rink page.
  if (
    request.method === "GET" &&
    (role === "rinks"
      ? !/^\/(?:api|auth|health)(?:\/|$)|\./.test(url.pathname)
      : role === "apex" && ownerOf(url.pathname) === "rinks")
  )
    return (
      (await rinkPage(
        request,
        env.ASSETS,
        installUrl(env.DISCORD_APPLICATION_ID),
      )) ?? accessPage(request, env, "rink", 404)
    );
  if (request.method === "GET" && role === "apex") {
    // For teams with an invitation: open to anyone with the link, listed nowhere.
    if (url.pathname === "/hone+")
      return hashedPage(plusPage, plusHashes, url.origin, true);
    if (/^\/hone(?:\+|%2B)\/?$/i.test(url.pathname))
      return Response.redirect(`${url.origin}/hone+${url.search}`, 301);
  }
  const form = await accountRequestRoute(request, env, url);
  if (form) return form;
  const accountPage =
    hostMode(url.hostname) === "single" && url.pathname === PINNED_ACCOUNT;
  // The script-free form posts only to the page that served it. Keep its
  // original server and sign-in destination through the subsequent GET.
  if (
    request.method === "POST" &&
    (role === "auth" || hostMode(url.hostname) === "single") &&
    (accountPage ||
      url.pathname === "/signin" ||
      (url.pathname === "/" &&
        (role === "auth" ||
          url.searchParams.has("next") ||
          url.searchParams.has("guild"))))
  ) {
    if (
      !validOrigin(request, env) ||
      request.headers.get("Origin") !== url.origin
    )
      return new Response(null, { status: 403 });
    const invalid = () => new Response(null, { status: 400 });
    if (
      request.headers.get("Content-Type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded"
    )
      return invalid();
    let body: string;
    try {
      body = await bodyText(request, url.pathname === "/signin" ? 1536 : 64);
    } catch {
      return invalid();
    }
    const params = new URLSearchParams(body);
    if (url.pathname === "/signin" && params.has("step"))
      return emailStep(request, env, ctx, params);
    if (body.length > 64) return invalid();
    const theme = params.get("theme");
    if (params.size !== 1 || !isTheme(theme)) return invalid();
    // With `next`, the page this leads back to can move on to the app. The
    // script's own post needs the redirect to know that the theme was saved.
    const moves = postedForm(request) && url.searchParams.has("next");
    const kept = chosen({
      theme,
      mark: readHolidayMark(request.headers.get("Cookie")),
      date: dateOf(request),
    });
    const saved = new Response(null, {
      status: 303,
      headers: {
        // From a page at this very address, a fragment alone would load nothing.
        Location: moves ? url.href : `${url.href}#theme-open`,
        "Cache-Control": "no-store",
      },
    });
    if (kept.theme)
      saved.headers.append("Set-Cookie", themeCookie(kept.theme, url));
    if (kept.mark)
      saved.headers.append("Set-Cookie", holidayCookie(kept.mark, url));
    return moves ? leavesHost(saved) : saved;
  }
  if (
    request.method === "GET" &&
    (accountPage ||
      (role === "auth" && (url.pathname === "/" || url.pathname === "/signin")))
  ) {
    const session = await loginSession(request, env, true).catch(() => null);
    const next = accountReturn(signInDestination(url.searchParams), request);
    // An old /signin?next= link goes on to its page; without one the page says who is signed in.
    // An app's sheet shows every method even when it already holds a session.
    const sheet = await nativeInProgress(request, env, session);
    if (session && !sheet && url.searchParams.has("next"))
      return Response.redirect(
        new URL(loginReturnUrl(next, url.origin), url).href,
        302,
      );
    if (session && !sheet)
      return signedInPage(
        session,
        url.origin,
        await ownAccount(request, session, env),
        readWorn(request),
        // The demo has no methods of its own.
        session.audience
          ? undefined
          : {
              rows: await ownMethods(env, session.accountId).catch(() => null),
              canChange: session.method === "discord",
            },
      );
    return signInPage(
      next,
      await signedServer(env, next),
      url.origin,
      readWorn(request),
      undefined,
      request.headers.get("User-Agent") ?? "",
      sheet?.attempt,
      env,
    );
  }
  if (request.method === "GET" && url.pathname === "/index.html")
    return Response.redirect(new URL(`/${url.search}`, url).href, 302);
  if (
    request.method === "GET" &&
    url.pathname === "/apps" &&
    url.searchParams.get("from") !== "app"
  ) {
    const target = await landing(request, env, "/apps");
    if (target) return Response.redirect(new URL(target, url).href, 302);
  }
  if (
    request.method === "GET" &&
    (url.pathname === "/signin" ||
      (url.pathname === "/" &&
        role === "apex" &&
        !url.searchParams.has("frame_id")))
  ) {
    // Where hosts are split, an old link to the apex that names a server or a destination goes to go, which signs the person in when needed.
    const homepage = url.pathname === "/";
    const directed =
      url.searchParams.has("guild") || url.searchParams.has("next");
    if (homepage && directed && hostMode(url.hostname) !== "single")
      return Response.redirect(
        `${originOf(url.origin, "go")}/${url.search}`,
        302,
      );
    const session = await loginSession(request, env, true).catch(() => null);
    if (homepage && !directed)
      return marketingPage(env, url.origin, { signedIn: Boolean(session) });
    if (session)
      return Response.redirect(
        new URL(
          homepage
            ? safeReturnPath(`/${url.search}`)
            : signInDestination(url.searchParams),
          url,
        ).href,
        302,
      );
    const next = signInDestination(url.searchParams);
    return signInPage(
      next,
      await signedServer(env, next),
      url.origin,
      readWorn(request),
      undefined,
      request.headers.get("User-Agent") ?? "",
      undefined,
      env,
    );
  }
  const installResponse = await appInstallRoute(request, env);
  if (installResponse) return installResponse;
  if (request.method === "GET" && dashboardPage(internalPath(url)))
    return env.ASSETS.fetch(new Request(new URL("/index.html", url)));
  if (request.method === "GET" && url.pathname === "/access.css")
    return new Response(accessStyles + accessThemeStyles, {
      headers: { "Content-Type": "text/css; charset=utf-8" },
    });
  const selfAccount = await selfAccountRoute(request, env, ctx);
  if (selfAccount) return selfAccount;
  const creditResponse = await creditRoute(request, env);
  if (creditResponse) return creditResponse;
  const honeResponse = await coachingRoute(request, env);
  if (honeResponse) return honeResponse;
  const profileResponse = await profileRoute(request, env);
  if (profileResponse) return profileResponse;
  const agenda = await agendaRoute(request, env);
  if (agenda) return agenda;
  const playerResponse = await playerRoute(request, env);
  if (playerResponse) return playerResponse;
  const joinResponse = await joinRequestRoute(request, env);
  if (joinResponse) return joinResponse;
  const playerActionResponse = await playerActionRoute(request, env);
  if (playerActionResponse) return playerActionResponse;
  const benchResponse = await gamedayBenchRoute(request, env);
  if (benchResponse) return benchResponse;
  if (url.pathname === "/auth/activity") {
    if (request.method !== "POST")
      return new Response("Method not allowed", { status: 405 });
    if (!validOrigin(request, env) || !isJsonRequest(request))
      return Response.json(
        { error: "Invalid request origin." },
        { status: 403 },
      );
    let payload: unknown;
    try {
      payload = JSON.parse(await bodyText(request, 8192));
    } catch {
      return Response.json(
        { error: "Invalid authorization request." },
        { status: 400 },
      );
    }
    return activitySignIn(
      payload,
      env,
      url.origin,
      request.headers.get("CF-Connecting-IP") ?? "unknown",
    );
  }
  if (url.pathname === "/api/config" && request.method === "GET")
    return Response.json({ applicationId: env.DISCORD_APPLICATION_ID });
  if (
    ["/activity.js", "/discord.js"].includes(url.pathname) &&
    request.method === "GET"
  )
    return new Response(
      url.pathname === "/activity.js"
        ? activity
        : discordScript.replace(
            "__CANONICAL_HOST__",
            new URL(CANONICAL_ORIGIN).host,
          ),
      { headers: { "Content-Type": "text/javascript; charset=utf-8" } },
    );
  if (url.pathname.startsWith("/hollow-images/") && request.method === "GET") {
    const hollow = HOLLOW_CATALOG.find(
      (item) => `/hollow-images/${item.id}` === url.pathname,
    );
    if (!hollow) return new Response("Not found", { status: 404 });
    const response = await fetch(hollowImage(hollow.id), {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    const type = response.headers.get("Content-Type")?.split(";")[0]?.trim();
    const image =
      response.ok && type && HOLLOW_IMAGE_TYPES.includes(type)
        ? await readBody(response, HOLLOW_IMAGE_MAX_BYTES)
        : null;
    if (!image || !type) {
      if (!response.bodyUsed) await response.body?.cancel();
      return new Response("Not found", { status: 404 });
    }
    return new Response(image, { headers: { "Content-Type": type } });
  }
  if (request.method === "GET") {
    const photo =
      /^\/(guild-icons|avatars)\/(\d{17,20}\/(?:a_)?[a-f\d]{32}\.png)$/.exec(
        url.pathname,
      );
    const logo = /^\/team-logos\/(\d{17,20}\.png)$/.exec(url.pathname);
    const cdnPath = photo
      ? `${photo[1] === "avatars" ? "avatars" : "icons"}/${photo[2]}`
      : logo && `emojis/${logo[1]}`;
    if (cdnPath) {
      const response = await fetch(
        `https://cdn.discordapp.com/${cdnPath}?size=128`,
        { signal: AbortSignal.timeout(5000) },
      );
      return new Response(response.body, {
        status: response.status,
        headers: { "Content-Type": "image/png" },
      });
    }
    if (url.pathname === "/emojis") {
      const framed = url.searchParams.has("frame_id");
      return supportPage(
        env,
        "emojis",
        // Inside Discord whoever reads it is signed in, and Front Office opens in the frame.
        framed
          ? emojiPage.replaceAll(
              /href="{{signin}}">[^<]*/g,
              `href="/dashboard">${APP_NAMES.dashboard}`,
            )
          : emojiPage,
        url.origin,
        200,
        framed ? "/dashboard" : "",
      );
    }
    if (url.pathname === "/emojis.js")
      return new Response(emojiScript, {
        headers: { "Content-Type": "text/javascript; charset=utf-8" },
      });
    if (url.pathname === "/api/emojis") {
      const { emojiCatalogue } = await import("./emoji-gallery");
      return Response.json({ emojis: emojiCatalogue() });
    }
    // The gallery stands on another host than the guides, and reads only from its own.
    if (url.pathname === "/emojis/guides.json")
      return (await import("./docs")).docsSearch(url.origin);
    if (url.pathname.startsWith("/emojis/"))
      return (await import("./emoji-gallery")).emojiFile(url.pathname);
  }
  if (
    (url.pathname === "/terms" || url.pathname === "/privacy") &&
    request.method === "GET"
  )
    return url.pathname === "/terms"
      ? supportPage(env, "terms", terms, url.origin)
      : supportPage(env, "privacy", privacy, url.origin);
  if (url.pathname === "/bot" && request.method === "GET") {
    const limits = botLimits(env);
    const fill: Record<string, string> = {
      agent: USER_AGENT,
      ...botLines(),
      gap: String(limits.gap),
      daily: limits.daily.toLocaleString("en-US"),
      global: limits.global.toLocaleString("en-US"),
      rinkLimits: rinkLimits(env),
    };
    return supportPage(
      env,
      "bot",
      botPage.replace(
        /\{\{(\w+)\}\}/g,
        (token, name: string) => fill[name] ?? token,
      ),
      url.origin,
    );
  }
  const leagueLogo =
    /^\/league-logos\/([a-z]+)\/([0-9a-f]{64})\.(png|jpg|gif)$/.exec(
      url.pathname,
    );
  if (leagueLogo && request.method === "GET") {
    const [, provider = "", hash = "", extension] = leagueLogo;
    const image = sourceOf(provider)
      ? await env.LEAGUE_FEEDS.getByName(provider).image(hash)
      : null;
    if (!image || IMAGE_EXTENSION[image.mime] !== extension)
      return new Response("Not found", { status: 404 });
    return new Response(image.bytes, {
      headers: {
        "Content-Type": image.mime,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }
  if (url.pathname === "/icon.svg" && request.method === "GET")
    return new Response(icon, {
      headers: { "Content-Type": "image/svg+xml; charset=utf-8" },
    });
  const configured = Boolean(
    env.DISCORD_APPLICATION_ID &&
      env.DISCORD_PUBLIC_KEY &&
      env.DISCORD_BOT_TOKEN,
  );
  if (url.pathname === "/health" && request.method === "GET") {
    if (configured)
      ctx.waitUntil(
        env.WORKSHOPS.getByName("member-directory").bootstrapGuildDirectory(),
      );
    return Response.json({
      status: configured ? "ok" : "setup_required",
      service: "sharpen",
      version: "0.7.0",
      commit: env.COMMIT,
    });
  }
  const platform = await platformRoute(request, env, ctx);
  if (platform) return platform;
  if (url.pathname.startsWith("/auth/"))
    return (
      (await accountsRoute(request, env)) ??
      new Response("Not found", { status: 404 })
    );
  if (url.pathname.startsWith("/api/")) {
    if (url.pathname === "/api/logout" && request.method === "POST") {
      // A doubled cookie reads as no session; sign-out ends every copy that verifies.
      const doubled = isDoubled(request);
      let sessions: SignedIn[];
      if (doubled) {
        sessions = await doubledSessions(request, env).catch(() => []);
        if (
          !validOrigin(request, env) ||
          !isJsonRequest(request) ||
          (sessions.length &&
            !(
              await Promise.all(
                sessions.map((s) =>
                  secretMatches(request.headers.get("X-CSRF-Token"), s.csrf),
                ),
              )
            ).some(Boolean))
        )
          return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
      } else {
        const session = await apiSession(request, env);
        if (session instanceof Response) return session;
        if (!(await validJsonWrite(request, env, session.csrf)))
          return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
        sessions = [session];
      }
      const headers = new Headers();
      try {
        for (const value of await revokeSession(sessions, request, env))
          headers.append("Set-Cookie", value);
      } catch {
        return accessUnavailable("logout");
      }
      // A renewal from the read above must not bring the cookie back.
      renewedCookies(request, new Headers());
      return Response.json({ signedOut: true }, { headers });
    }
    if (url.pathname === "/api/session" && request.method === "GET") {
      const session = await apiSession(request, env);
      if (session instanceof Response) return session;

      return Response.json({ csrf: session.csrf });
    }
    if (url.pathname === "/api/servers" && request.method === "GET") {
      const session = await apiSession(request, env);
      if (session instanceof Response) return session;
      let servers: ServerList | null;
      const paused: string[] = [];
      try {
        if (url.searchParams.get("refresh") === "1")
          await forgetServers(session, env);
        servers = await managedServers(session, env, false, undefined, (id) =>
          paused.push(id),
        );
      } catch {
        return accessUnavailable("servers");
      }
      if (!servers) return tooManyRequests();
      const asked = url.searchParams.get("guild");
      const guild = isSnowflake(asked) ? asked : null;
      // A server that has Sharpen gets no address: what it asks for is on its own checks.
      const has =
        !!guild &&
        (paused.includes(guild) || servers.some(({ id }) => id === guild));
      return Response.json({
        servers,
        ...(!has && {
          installUrl: installUrl(env.DISCORD_APPLICATION_ID, guild),
        }),
      });
    }
    if (url.pathname === "/api/apps" && request.method === "GET") {
      const session = await apiSession(request, env);
      if (session instanceof Response) return session;
      let list: Awaited<ReturnType<typeof listApps>>;
      try {
        if (url.searchParams.get("refresh") === "1")
          await forgetServers(session, env);
        list = await listApps(session, env, undefined, true);
      } catch {
        return accessUnavailable("apps");
      }
      return list
        ? Response.json({
            ...list,
            installUrl: installUrl(env.DISCORD_APPLICATION_ID),
          })
        : tooManyRequests();
    }
    const auth = await authenticate(request, env);
    if (auth instanceof Response) return auth;
    if (auth.session.audience === "review")
      return new Response(null, { status: 403 });
    const guildId = auth.guildId;
    const workshop = env.WORKSHOPS.getByName(guildId);
    await workshop.ensureBootstrapped(guildId);
    const access = await workshop.access(auth.actor);
    const operator = access === "operator";
    const operatorRequired = async () => {
      await forgetServers(auth.session, env);
      return Response.json(
        { error: "Staff access required." },
        { status: 403 },
      );
    };
    // Settings answers managers and administrators too, who may hold no sharpener role, and
    // loads with every module off (settings design 4.2); the Workshop checks who may switch.
    const settingsRoute = url.pathname === "/api/settings";
    const setupRoute = url.pathname === "/api/setup";
    if (settingsRoute || setupRoute) {
      const tiers = await workshop.accessTiers(auth.actor);
      // Still a member: their server list stays.
      if (!tiers.manager && !tiers.sharpener)
        return Response.json(
          { error: setupRoute ? ACCESS_ERRORS.setup : ACCESS_ERRORS.settings },
          { status: 403 },
        );
      if (
        settingsRoute &&
        request.method === "GET" &&
        url.searchParams.get("sync") === "1" &&
        !tiers.manager
      )
        return Response.json({ error: ACCESS_ERRORS.denied }, { status: 403 });
      // Setting a server up is for managers; the one rank check, before any check in Discord.
      if (setupRoute && !tiers.manager)
        throw new InputError(ACCESS_ERRORS.setup);
    }
    // Members who may create sessions may post the schedule action (mutate applies that gate);
    // holders of a configured organizer role also get the schedule form's data.
    if (
      !operator &&
      !settingsRoute &&
      !setupRoute &&
      !(
        (access &&
          request.method === "POST" &&
          url.pathname === "/api/action") ||
        (access === "organizer" &&
          request.method === "GET" &&
          url.pathname === "/api/dashboard")
      )
    )
      return operatorRequired();
    if (request.method === "GET" && url.pathname === "/api/report") {
      const period = reportPeriod(url.searchParams.get("period"));
      if (!period)
        return Response.json({ error: "Choose a period." }, { status: 400 });
      return Response.json(await workshop.sharpeningReport(auth.actor, period));
    }
    if (request.method === "GET" && url.pathname === "/api/dashboard") {
      const manager = (await workshop.accessTiers(auth.actor)).manager;
      const dashboard = !operator
        ? await workshop.schedulingView(auth.actor)
        : manager
          ? await workshop.dashboard(auth.actor, guildId)
          : await workshop.sharpenerDashboard(auth.actor, guildId);
      await chargeReads(env, auth.session, GUILD_CHOICE_UNITS);
      const choices = guildChoices(
        await workshop.guildLists(guildId),
        guildId,
        auth.actor,
        manager,
      );
      if (!choices) return accessUnavailable("lists");
      const { channels, forums, roles } = choices;
      return Response.json({
        ...dashboard,
        csrf: auth.csrf,
        channels,
        roles,
        ...(manager && { forums }),
      });
    }
    if (request.method === "GET" && setupRoute) {
      const { rights, ...view } = await workshop.setupRead(auth.actor);
      // Ordinary onboarding polls do not need Discord's pick lists.
      // "1" as the page opens; "fresh" when the person asks for the lists again.
      const lists = url.searchParams.get("lists");
      if (lists !== "1" && lists !== "fresh")
        return Response.json({ ...view, csrf: auth.csrf });
      await chargeReads(env, auth.session, GUILD_CHOICE_UNITS);
      const found = await workshop.guildLists(guildId, lists === "fresh");
      const choices = guildChoices(found, guildId, auth.actor, true);
      const { channels, roles } = found;
      if (!channels || !roles || !choices) return accessUnavailable("lists");
      return Response.json({
        ...view,
        csrf: auth.csrf,
        ...choices,
        ...setupReach(
          env.DISCORD_APPLICATION_ID,
          guildId,
          { channels, roles },
          view.places,
          rights,
        ),
      });
    }
    if (request.method === "GET" && settingsRoute) {
      if (url.searchParams.get("sync") === "1")
        return Response.json(await workshop.syncHistory(auth.actor));
      if (url.searchParams.has("example")) {
        const typed = exampleInput(Object.fromEntries(url.searchParams));
        const units = drawingUnits(typed.kind);
        if (units) await chargeReads(env, auth.session, units);
        return Response.json(
          await workshop.postExample(auth.actor, typed, guildId),
        );
      }
      if (url.searchParams.get("home") === "1") {
        const home = await workshop.officeHome(auth.actor);
        return home
          ? Response.json(home)
          : Response.json({ error: ACCESS_ERRORS.denied }, { status: 403 });
      }
      const view = await workshop.settingsRead(auth.actor, guildId);
      const manager = view.scope === "manager";
      await chargeReads(env, auth.session, GUILD_CHOICE_UNITS);
      const choices = guildChoices(
        await workshop.guildLists(guildId),
        guildId,
        auth.actor,
        manager,
      );
      if (!choices) return accessUnavailable("lists");
      const { channels, forums, roles } = choices;
      // Only a manager can edit the role fields.
      return Response.json({
        ...view,
        csrf: auth.csrf,
        channels,
        ...(manager && { forums, roles }),
      });
    }
    if (request.method !== "POST")
      return Response.json({ error: "Method not allowed." }, { status: 405 });
    if (!(await validJsonWrite(request, env, auth.csrf)))
      return Response.json({ error: ACCESS_ERRORS.stale }, { status: 403 });
    if (url.pathname !== "/api/action" && !settingsRoute && !setupRoute)
      return Response.json({ error: "Not found." }, { status: 404 });
    let payload: Record<string, unknown>;
    try {
      payload = await jsonObject(request, 65536);
    } catch {
      return Response.json({ error: "Invalid request." }, { status: 400 });
    }
    if (setupRoute) {
      const entry = stepOf(payload.module, payload.step);
      const verified: string[] = [];
      if (
        payload.action === "setup-step" &&
        payload.skip !== true &&
        entry?.fields.length
      ) {
        const stored = await workshop.storedSettings();
        for (const [section, values] of stepEntries(
          entry,
          payload.values ?? {},
        ))
          verified.push(
            ...(await verifySection(env, guildId, section, values, stored)),
          );
      }
      const outcome = await workshop.submitSetup(
        auth.actor,
        guildId,
        payload,
        verified,
      );
      if ("error" in outcome)
        throw new InputError(outcome.error, outcome.field);
      return Response.json(outcome.result);
    }
    if (settingsRoute) {
      // A section save checks in this server only the channels and roles it changes.
      const values = payload.values;
      const verified =
        payload.action === "settings-section" &&
        isSectionId(payload.section) &&
        values &&
        typeof values === "object"
          ? await verifySection(
              env,
              guildId,
              payload.section,
              values as Record<string, unknown>,
              await workshop.storedSettings(),
            )
          : [];
      const outcome = await workshop.submitSettings(
        auth.actor,
        guildId,
        payload,
        verified,
      );
      if ("error" in outcome)
        throw new InputError(outcome.error, outcome.field);
      return Response.json(outcome.result);
    }
    if (!operator && payload.action !== "schedule") return operatorRequired();
    if (payload.action === "equipment-detach")
      return Response.json(
        await workshop.detachEquipmentServer(
          auth.actor,
          guildId,
          payload.target,
        ),
      );
    if (payload.action === "equipment-pool")
      return Response.json(
        await connectEquipment(
          auth.actor,
          auth.session,
          guildId,
          payload.sourceGuildId,
          env,
          payload.requestId,
          typeof payload.confirmLeavePool === "string"
            ? payload.confirmLeavePool
            : undefined,
        ),
      );
    // Every channel a slot is saved or posted to is checked in this server first. A settings save
    // checks only what it changes: a stored value Discord no longer has never blocks it.
    const stored: Record<string, unknown> =
      payload.action === "settings" ? await workshop.storedSettings() : {};
    const destinations: [SlotId, unknown][] =
      payload.action === "settings"
        ? CHANNEL_SLOTS.flatMap((slot): [SlotId, unknown][] =>
            "settings" in slot.stored &&
            valueAt(payload.settings, slot.stored.settings) !==
              valueAt(stored, slot.stored.settings)
              ? [[slot.id, valueAt(payload.settings, slot.stored.settings)]]
              : [],
          ).filter(([, id]) => typeof id === "string" && isSnowflake(id))
        : payload.action === "panel" || payload.action === "post-channel"
          ? [["sharpening.panel", payload.channelId]]
          : payload.action === "schedule" || payload.action === "session-edit"
            ? [["sharpening.sessions", payload.channelId]]
            : [];
    const verified: string[] = [];
    for (const [slot, destination] of destinations) {
      if (!destination) continue;
      if (!isSnowflake(destination))
        return Response.json(
          { error: "Choose a Discord channel." },
          { status: 400 },
        );
      if (
        !(await validateSlotChannel(
          env.DISCORD_BOT_TOKEN,
          guildId,
          slot,
          destination,
        ))
      )
        return Response.json(
          {
            error: SLOT_CHANNEL_REFUSED,
            ...("settings" in SLOT_REGISTRY[slot].stored &&
            payload.action === "settings"
              ? { field: SLOT_REGISTRY[slot].stored.settings.split(".").pop() }
              : {}),
          },
          { status: 400 },
        );
      verified.push(destination);
    }
    // Every role a role slot is saved with that it did not hold already is one of this server's roles.
    const settingsPayload =
      payload.action === "settings" &&
      payload.settings &&
      typeof payload.settings === "object"
        ? (payload.settings as Record<string, unknown>)
        : {};
    for (const slot of ROLE_SLOTS) {
      if (!("settings" in slot.stored)) continue;
      const key = slot.stored.settings;
      const held = [stored[key]].flat();
      const added = [settingsPayload[key]]
        .flat()
        .filter(
          (id): id is string =>
            typeof id === "string" && id !== "" && !held.includes(id),
        );
      if (
        !(await validateSlotRole(env.DISCORD_BOT_TOKEN, guildId, [
          ...new Set(added),
        ]))
      )
        return Response.json(
          { error: SLOT_ROLE_REFUSED, field: key },
          { status: 400 },
        );
    }
    const outcome = await workshop.submit(
      auth.actor,
      guildId,
      payload,
      verified,
    );
    if ("error" in outcome) {
      if (outcome.retry)
        return Response.json(
          { error: outcome.error, code: "still-saving" },
          { status: 503 },
        );
      throw new InputError(outcome.error, outcome.field);
    }
    return Response.json(outcome.result);
  }
  if (url.pathname !== "/interactions")
    return request.method === "GET" &&
      request.headers.get("Accept")?.includes("text/html")
      ? accessPage(request, env, "missing", 404)
      : new Response("Not found", { status: 404 });
  if (request.method !== "POST")
    return new Response("Method not allowed", {
      status: 405,
      headers: { Allow: "POST" },
    });
  if (!configured)
    return new Response("Discord setup required", { status: 503 });
  let body: string;
  try {
    body = await bodyText(request);
  } catch {
    return new Response("Payload too large", { status: 413 });
  }
  if (!(await verifyDiscordRequest(request, body, env.DISCORD_PUBLIC_KEY)))
    return new Response("Invalid signature", { status: 401 });
  let interaction: unknown;
  try {
    interaction = JSON.parse(body);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  if (!isInteraction(interaction))
    return new Response("Invalid interaction", { status: 400 });
  if (interaction.type === 1) return Response.json({ type: 1 });
  if (interaction.application_id !== env.DISCORD_APPLICATION_ID)
    return new Response("Wrong application", { status: 403 });
  // A team button in a direct message carries its server: only those reach a Workshop from a DM.
  const dmServer = dmGuild(todaysInteraction(interaction));
  if (dmServer)
    try {
      return Response.json(
        await env.WORKSHOPS.getByName(dmServer).handleDm(
          interaction,
          url.origin,
        ),
      );
    } catch {
      console.error(JSON.stringify({ event: "interaction_failed" }));
      return Response.json(
        privateMessage(
          refuse("broke_after", {}, { rows: openSharpen(url.origin) }),
        ),
      );
    }
  if (
    !isSnowflake(interaction.guild_id) ||
    !isSnowflake(interaction.channel_id) ||
    !interaction.member
  )
    return Response.json(
      privateReply(
        says(outsideServer(interaction.data), {}),
        openSharpen(url.origin),
      ),
    );
  try {
    return Response.json(
      await env.WORKSHOPS.getByName(interaction.guild_id).handle(
        interaction,
        url.origin,
      ),
    );
  } catch (error) {
    if (error instanceof Error && error.name === "InputError")
      return Response.json(
        privateReply(error.message, errorControls(interaction.data?.custom_id)),
      );
    console.error(JSON.stringify({ event: "interaction_failed" }));
    return Response.json(
      privateMessage(
        refuse(
          "broke_after",
          {},
          { rows: errorControls(interaction.data?.custom_id) },
        ),
      ),
    );
  }
}
let sourcesOffChecked = false;
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const role = hostRole(url.hostname);
    if (
      role &&
      url.protocol === "http:" &&
      hostMode(url.hostname) === "production"
    ) {
      // Upgrade before dispatch, including writes, and use the production HTTPS port.
      url.protocol = "https:";
      url.port = "";
      return new Response(null, {
        status: 308,
        headers: { ...security, Location: url.href },
      });
    }
    // Before anything that reads a session. The runner and the coordinator answer these doors.
    if (url.pathname.startsWith(doorPath))
      // The cast goes for the runners once `HoneRunner` has `hand` and `lease`.
      return filmDoors(request, env as Env & Pick<DoorEnv, "HONE_RUNNERS">);
    if (!sourcesOffChecked) {
      sourcesOffChecked = true;
      const unknown = unknownSourcesOff(env);
      if (unknown.length)
        console.warn(
          JSON.stringify({ event: "league_sources_off_unknown", unknown }),
        );
    }
    const head = request.method === "HEAD";
    let response: Response;
    try {
      response = await route(request, env, ctx).catch((error) => {
        if (error instanceof LookupsExceeded) return tooManyRequests();
        throw error;
      });
    } catch (error) {
      // RPC errors preserve the message but not always the original prototype.
      const input =
        error instanceof InputError ||
        (error instanceof Error && error.name === "InputError");
      console.error(
        JSON.stringify({
          event: "request_failed",
          input,
          fault: input ? undefined : fault(error),
        }),
      );
      response =
        !input &&
        request.method === "GET" &&
        request.headers.get("Accept")?.includes("text/html")
          ? errorPage(new URL(request.url).origin, readAppearance(request))
          : Response.json(
              {
                error:
                  input && error instanceof Error
                    ? error.message
                    : "Couldn’t complete the request.",
                field: error instanceof InputError ? error.field : undefined,
              },
              { status: input ? 400 : 500 },
            );
    }
    const secured = new Response(head ? null : response.body, response);
    if (response.status < 400 && startsSession(secured.headers)) {
      await bindNativeSession(request, env, secured.headers);
      clearEndedSoon(env, ctx);
    }
    // Before renewedCookies: it also clears ended sessions, and markSession would
    // read that as a sign-out, which drops the changes still waiting to be sent.
    if (response.status !== 403)
      markSession(
        request.url,
        secured.headers,
        request.headers.has(MARKER_HEADER) && heldSession(request),
      );
    // A refused request sets no cookie at all.
    renewedCookies(
      request,
      response.status === 403 ? new Headers() : secured.headers,
    );
    const ownCaching =
      response.ok &&
      (WORKER_FILE.test(url.pathname) ||
        PUBLIC_FILM.test(url.pathname) ||
        ["public, max-age=31536000, immutable", MANIFEST_CACHE].includes(
          response.headers.get("Cache-Control") ?? "",
        ));
    if (url.pathname.startsWith("/api/"))
      secured.headers.set(MINIMUM_BUILD_HEADER, String(MINIMUM_BUILD));
    for (const [name, value] of Object.entries(security))
      if (
        !(
          name === "Cache-Control" &&
          (ownCaching ||
            response.headers.get("Cache-Control") === "private, no-store")
        ) &&
        !(name === "Content-Security-Policy" && ownPolicy.has(response))
      )
        secured.headers.set(name, value);
    const nonce = accessStyleNonce.get(response);
    if (nonce)
      secured.headers.set(
        "Content-Security-Policy",
        security["Content-Security-Policy"].replace(
          "style-src 'self'",
          `style-src 'self' 'nonce-${nonce}'`,
        ),
      );
    // A response that sets a session cookie is for one browser and is never stored.
    if (
      secured.headers
        .getSetCookie()
        .some((c) => /^(?:__Secure-)?sharpen[._](?:session|marker)/.test(c)) &&
      !/(?=.*\bprivate\b)(?=.*\bno-store\b)/.test(
        secured.headers.get("Cache-Control") ?? "",
      )
    )
      secured.headers.set("Cache-Control", "private, no-store");
    if (secured.headers.get("Content-Type") === "image/svg+xml")
      secured.headers.set(
        "Content-Security-Policy",
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
      );
    const pathname = internalPath(url);
    // The sign-in page at / is not the activity root: only /?frame_id is framed.
    const activityRoot = pathname !== "/" || url.searchParams.has("frame_id");
    // The auth host is never framed, by Discord or anyone.
    const framable = role !== "auth";
    if (
      framable &&
      ((dashboardPage(pathname) && activityRoot) || pathname === "/emojis")
    )
      secured.headers.set(
        "Content-Security-Policy",
        // The emoji page admits its own style by hash, so its policy stays.
        (
          (ownPolicy.has(response) &&
            response.headers.get("Content-Security-Policy")) ||
          security["Content-Security-Policy"]
        ).replace(
          "frame-ancestors 'none'",
          "frame-ancestors 'self' https://discord.com https://ptb.discord.com https://canary.discord.com https://discordapp.com https://ptb.discordapp.com https://canary.discordapp.com",
        ),
      );
    return afterPost(request, response, withoutGetTheApp(request, secured));
  },
  async scheduled(_event, env) {
    // Neither failing stops the other.
    const [saver, coordinator] = await Promise.allSettled([
      env.HONE_SAVER.getByName("installation").wake(),
      env.HONE_COORDINATOR?.getByName("installation").wake(),
    ]);
    if (saver.status === "rejected") throw saver.reason;
    if (coordinator.status === "rejected") throw coordinator.reason;
  },
} satisfies ExportedHandler<Env>;

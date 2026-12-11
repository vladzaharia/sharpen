import icon from "../assets/icon.svg?raw";
import botPage from "../web/bot.html?raw";
import discordScript from "../web/discord.js?raw";
import emojiPage from "../web/emojis.html?raw";
import emojiScript from "../web/emojis.js?raw";
import activity from "../web/generated/activity.js?raw";
import gameSheet from "../web/generated/game-sheet.html?raw";
import gameSheetHashes from "../web/generated/game-sheet-csp.json";
import review from "../web/generated/motion-review.html?raw";
import reviewHashes from "../web/generated/motion-review-csp.json";
import rinksidePage from "../web/generated/rinkside.html?raw";
import rinksideHashes from "../web/generated/rinkside-csp.json";
import sitePage from "../web/generated/site.html?raw";
import siteHashes from "../web/generated/site-csp.json";
import privacy from "../web/privacy.html?raw";
import accessStyles from "../web/styles.css?raw";
import terms from "../web/terms.html?raw";
import { appInstallRoute, MANIFEST_CACHE } from "./app-install";
import { landing, listApps } from "./apps";
import {
  accessPage,
  activityLogin,
  authenticate,
  authRoute,
  clearPlantedSession,
  endSession,
  forgetServers,
  loginSession,
  managedServers,
  revokeSession,
  type ServerList,
  safeReturnPath,
  signInDestination,
  tooManyRequests,
  validCsrf,
  validOrigin,
} from "./auth";
import {
  type ChannelOverwrite,
  canViewChannel,
  channelPermissions,
  installUrl,
  validateSlotChannel,
  validateSlotRole,
} from "./channel-permissions";
import {
  EDITOR_REFUSED,
  SLOT_CHANNEL_REFUSED,
  SLOT_ROLE_REFUSED,
} from "./copy";
import {
  CHANNEL_SLOTS,
  ROLE_SLOTS,
  SLOT_REGISTRY,
  type SlotId,
  stepOf,
} from "./core/module-registry";
import { stepEntries } from "./core/onboarding";
import {
  isSectionId,
  SECTION_REGISTRY,
  type SectionId,
  valueAt,
} from "./core/sections";
import { discordRequest, verifyDiscordRequest } from "./discord";
import { webUrl, withWebOrigin } from "./discord-layout";
import { privateReply } from "./discord-ui";
import { docsHashes, docsHtml, docsSitemap } from "./docs";
import { emojiCatalogue, emojiFile } from "./emoji-gallery";
import type { Env } from "./env";
import { connectEquipment } from "./equipment-controls";
import { gamedayBenchRoute } from "./gameday-bench-routes";
import { HOLLOW_CATALOG, hollowImage } from "./hollows";
import {
  type HostRole,
  hostMode,
  hostRole,
  internalPath,
  legacyAppRole,
  oauthStartHost,
  originOf,
  ownerOf,
  PAGE_HOSTS,
  publicUrl,
} from "./hosts";
import { InputError } from "./model";
import { CANONICAL_ORIGIN } from "./origin";
import { platformRoute } from "./platform-routes";
import { playerActionRoute } from "./player-action-routes";
import { playerRoute } from "./player-routes";
import { profileRoute } from "./profile-routes";
import { isInteraction, isSnowflake } from "./protocol";
import { validServerSignature } from "./server-link";
import { botLines } from "./stick-puck/adapters/index";
import { rinkLimits } from "./stick-puck/packs/index";
import { dmGuild } from "./team/dm";
import { USER_AGENT } from "./team/league/feed";
import { IMAGE_EXTENSION } from "./team/league/images";
import { botLimits, sourceOf, unknownSourcesOff } from "./team/league/sources";
import {
  dashboardPage,
  errorPage,
  type ServerBrand,
  serverOf,
  signedInPage,
  signInPage,
} from "./web-routes";

export { EquipmentPool } from "./equipment";
export { RinkFeed } from "./stick-puck/feed";
export { LeagueFeed } from "./team/league/feed";

import { errorControls } from "./workshop";

export { Workshop } from "./workshop";

/** The two origins Cloudflare Web Analytics needs: its beacon script, and where the beacon reports. */
const beaconScript = "https://static.cloudflareinsights.com";
const beaconConnect = "https://cloudflareinsights.com";

/** The one response allowed to keep its own Content-Security-Policy; every other response gets the strict default. */
const ownPolicy = new WeakSet<Response>();

const currentHomepage = { html: sitePage, hashes: siteHashes };
const motionPreviews = new Map([
  ["/motion", { html: review, hashes: reviewHashes }],
  ["/motion/game-sheet", { html: gameSheet, hashes: gameSheetHashes }],
  ["/motion/current", currentHomepage],
  ["/motion/rinkside", { html: rinksidePage, hashes: rinksideHashes }],
]);

/** Both public sites admit their own inline code by hash. Only their page links change with the host. */
function publicPage(
  html: string,
  hashes: { script: string; style: string },
  origin: string,
  preview = false,
) {
  let page = new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...(preview ? { "X-Robots-Tag": "noindex" } : {}),
      "Content-Security-Policy": `default-src 'self'; script-src ${hashes.script} ${beaconScript}; style-src-elem ${hashes.style}; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${beaconConnect}; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    },
  });
  if (hostMode(new URL(origin).hostname) !== "single")
    page = new HTMLRewriter()
      .on('a[href^="/"]', {
        element(link) {
          const path = link.getAttribute("href");
          if (path && !path.startsWith("//"))
            link.setAttribute("href", publicUrl(path, origin));
        },
      })
      .transform(page);
  ownPolicy.add(page);
  return page;
}

function marketingPage(
  env: Env,
  origin: string,
  edition = currentHomepage,
  preview = false,
) {
  const install = installUrl(env.DISCORD_APPLICATION_ID)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;");
  return publicPage(
    edition.html.replaceAll("{{install}}", install),
    edition.hashes,
    origin,
    preview,
  );
}

const security = {
  "Content-Security-Policy": `default-src 'self'; script-src 'self' ${beaconScript}; style-src 'self'; img-src 'self' data: https://cdn.shopify.com https://cdn.discordapp.com; connect-src 'self' ${beaconConnect}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Cache-Control": "no-store",
};
async function bodyText(request: Request, limit = 65536): Promise<string> {
  if (Number(request.headers.get("Content-Length")) > limit)
    throw new InputError("Request too large.");
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let total = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new InputError("Request too large.");
      }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
/** How long the sign-in page waits for a server's name, and how long a name is kept per server. */
export const BRAND_WAIT_MS = 800;
export const BRAND_CACHE_SECONDS = 180;
/** One cache entry per server: the key never carries the signature. */
export const brandKey = (guild: string) =>
  new Request(`https://sharpen.invalid/server-brand/${guild}`);
/**
 * The server a sign-in link names, only when Sharpen issued the link: nothing is cached or looked up before the signature verifies.
 * It never breaks the page: any error, or a lookup slower than the bound, is the plain page.
 */
export async function signedServer(env: Env, next: string) {
  const { guild, sig } = serverOf(next);
  if (!guild || !validServerSignature(env.SESSION_SECRET, guild, sig))
    return undefined;
  try {
    const key = brandKey(guild);
    const hit = await caches.default.match(key);
    if (hit) return ((await hit.json()) as ServerBrand | null) ?? undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const brand = await Promise.race([
      env.WORKSHOPS.getByName(guild).serverBrand(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("slow")), BRAND_WAIT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    await caches.default
      .put(
        key,
        Response.json(brand, {
          headers: { "Cache-Control": `max-age=${BRAND_CACHE_SECONDS}` },
        }),
      )
      .catch(() => undefined);
    return brand ?? undefined;
  } catch {
    return undefined;
  }
}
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
export function hostRedirect(
  request: Request,
  url: URL,
  hosts: ReadonlySet<HostRole> = PAGE_HOSTS,
): Response | null {
  const role = hostRole(url.hostname);
  if (!role) return new Response("Not found", { status: 404 });
  if (request.method !== "GET" || hostMode(url.hostname) === "single")
    return null;
  if (ownerOf(url.pathname) === "docs") {
    const target = publicUrl(
      url.pathname.replace(/\/+$/, "") + url.search,
      url.origin,
      hosts,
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
    const start = oauthStartHost(role);
    return start === role ? null : there(start, url.pathname);
  }
  if (url.pathname === "/signin")
    return role === "auth" ? null : there("auth", "/", 301);
  if (["/terms", "/privacy", "/bot"].includes(url.pathname))
    return role === "apex" ? null : there("apex", url.pathname, 301);
  // A host's own long form goes to its root.
  if (
    (role === "admin" && url.pathname === "/dashboard") ||
    (role === "home" && url.pathname === "/apps")
  )
    return here("/", 301);
  const path = internalPath(url);
  if (path === "/go") return null;
  const page =
    path === "/apps" || ownerOf(path) === "admin" || dashboardPage(path);
  if (!page) return null;
  // Printed labels and old Discord links: the apex sends a profile to the Player host's root.
  if (path === "/profile" && role !== "player")
    return there("player", "/", role === "apex" ? 301 : 302);
  const owner = ownerOf(path);
  if (owner === role) return null;
  // Apps pinned on the apex keep their old paths; the client decides what to show.
  if (role === "apex" && legacyAppRole(path)) return null;
  // Final: the apex's dashboard paths and Home base, and an app id under /apps on home or admin. A path a host does not own, and a printed label, stay 302.
  const final =
    (role === "apex" && (owner === "admin" || path === "/apps")) ||
    ((role === "home" || role === "admin") && path.startsWith("/apps/"));
  return Response.redirect(
    publicUrl(`${path}${url.search}`, url.origin, hosts),
    final ? 301 : 302,
  );
}
/** The text and announcement channels this person can see in Discord; a manager sees them all. */
async function channelsFor(
  env: Env,
  guildId: string,
  actor: { id: string; roles: string[] },
  manager: boolean,
) {
  const [channels, roles] = await Promise.all([
    discordRequest<
      {
        id: string;
        name: string;
        type: number;
        permission_overwrites?: ChannelOverwrite[];
      }[]
    >("GET", `/guilds/${guildId}/channels`, undefined, env.DISCORD_BOT_TOKEN),
    manager
      ? Promise.resolve(null)
      : discordRequest<{ id: string; permissions: string }[]>(
          "GET",
          `/guilds/${guildId}/roles`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
  ]);
  return (channels ?? [])
    .filter(
      (c) =>
        (c.type === 0 || c.type === 5) &&
        (manager ||
          canViewChannel(
            channelPermissions(
              guildId,
              actor.id,
              actor.roles,
              roles ?? [],
              c.permission_overwrites ?? [],
            ),
          )),
    )
    .map((c) => ({ id: c.id, name: c.name }));
}
async function route(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const role = hostRole(url.hostname);
  if (!role) return new Response("Not found", { status: 404 });
  // The go root, the home root and /go all run the one routing rule; ?from=app always shows Home base.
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
  const hosted = hostRedirect(request, url);
  if (hosted) return hosted;
  if (request.method === "GET") {
    const path = internalPath(url);
    if (path === "/docs/sitemap.xml") return docsSitemap();
    if (path === "/docs/robots.txt")
      return new Response(
        `User-agent: *\nAllow: /\n\nSitemap: ${publicUrl("/docs/sitemap.xml", CANONICAL_ORIGIN)}\n`,
        { headers: { "Content-Type": "text/plain; charset=utf-8" } },
      );
    if (url.pathname === "/robots.txt" || url.pathname === "/sitemap.xml")
      return env.ASSETS.fetch(request);
    if (ownerOf(path) === "docs") {
      const trimmed = path.replace(/\/+$/, "");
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
        if (html !== null) return publicPage(html, hashes, url.origin);
      }
    }
  }
  if (request.method === "GET" && role === "apex") {
    const preview = motionPreviews.get(url.pathname);
    if (preview) return marketingPage(env, url.origin, preview, true);
  }
  if (
    request.method === "GET" &&
    role === "auth" &&
    (url.pathname === "/" || url.pathname === "/signin")
  ) {
    const session = await loginSession(request, env, true).catch(() => null);
    // An old /signin?next= link goes on to its page; without one the page says who is signed in.
    if (session && url.searchParams.has("next"))
      return Response.redirect(
        new URL(publicUrl(signInDestination(url.searchParams), url.origin), url)
          .href,
        302,
      );
    if (session) return signedInPage(session, url.origin);
    const next = signInDestination(url.searchParams);
    return signInPage(next, await signedServer(env, next), url.origin);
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
    const split = hostMode(url.hostname) !== "single";
    if (
      split &&
      url.pathname === "/" &&
      (url.searchParams.has("guild") || url.searchParams.has("next"))
    )
      return Response.redirect(
        `${originOf(url.origin, "go")}/${url.search}`,
        302,
      );
    // A signed-in person never sees the sign-in screen.
    // Checked against the directory, not the isolate's cache, so a revoked session cannot bounce between this screen and the app.
    if (await loginSession(request, env, true).catch(() => null))
      return Response.redirect(
        split && url.pathname === "/"
          ? `${originOf(url.origin, "go")}/${url.search}`
          : new URL(
              url.pathname === "/signin"
                ? signInDestination(url.searchParams)
                : safeReturnPath(`/${url.search}`),
              url,
            ).href,
        302,
      );
    // A bare / is the marketing page; a link naming a server or a destination still gets the sign-in screen.
    if (
      url.pathname === "/" &&
      !url.searchParams.has("guild") &&
      !url.searchParams.has("next")
    )
      return marketingPage(env, url.origin);
    const next = signInDestination(url.searchParams);
    return signInPage(next, await signedServer(env, next), url.origin);
  }
  const installResponse = await appInstallRoute(request, env);
  if (installResponse) return installResponse;
  if (request.method === "GET" && dashboardPage(internalPath(url)))
    return env.ASSETS.fetch(new Request(new URL("/index.html", url)));
  if (request.method === "GET" && url.pathname === "/access.css")
    return new Response(accessStyles, {
      headers: { "Content-Type": "text/css; charset=utf-8" },
    });
  const profileResponse = await profileRoute(request, env);
  if (profileResponse) return profileResponse;
  const playerResponse = await playerRoute(request, env);
  if (playerResponse) return playerResponse;
  const playerActionResponse = await playerActionRoute(request, env);
  if (playerActionResponse) return playerActionResponse;
  const benchResponse = await gamedayBenchRoute(request, env);
  if (benchResponse) return benchResponse;
  if (url.pathname === "/auth/activity") {
    if (request.method !== "POST")
      return new Response("Method not allowed", { status: 405 });
    if (
      !validOrigin(request, env) ||
      !request.headers.get("Content-Type")?.startsWith("application/json")
    )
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
    return activityLogin(payload, env);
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
      signal: AbortSignal.timeout(5000),
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("Content-Type") || "image/png",
      },
    });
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
    if (url.pathname === "/emojis")
      return new Response(emojiPage, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    if (url.pathname === "/emojis.js")
      return new Response(emojiScript, {
        headers: { "Content-Type": "text/javascript; charset=utf-8" },
      });
    if (url.pathname === "/api/emojis")
      return Response.json({ emojis: await emojiCatalogue(env) });
    if (url.pathname.startsWith("/emojis/")) return emojiFile(request, env);
  }
  if (
    (url.pathname === "/terms" || url.pathname === "/privacy") &&
    request.method === "GET"
  )
    return new Response(url.pathname === "/terms" ? terms : privacy, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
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
    return new Response(
      botPage.replace(/\{\{(\w+)\}\}/g, (_, name: string) => fill[name] ?? ""),
      { headers: { "Content-Type": "text/html; charset=utf-8" } },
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
  const platform = await platformRoute(request, env);
  if (platform) return platform;
  if (url.pathname.startsWith("/auth/")) return authRoute(request, env);
  if (url.pathname.startsWith("/api/")) {
    const unavailable = () =>
      Response.json(
        { error: "Unable to verify current Discord membership." },
        { status: 503 },
      );
    if (url.pathname === "/api/logout" && request.method === "POST") {
      const session = await loginSession(request, env).catch(() => undefined);
      if (session === undefined) return unavailable();
      if (!session)
        return Response.json(
          { error: "Sign in with Discord." },
          { status: 401 },
        );
      if (
        !validOrigin(request, env) ||
        !(await validCsrf(request, session.csrf)) ||
        !request.headers.get("Content-Type")?.startsWith("application/json")
      )
        return Response.json(
          { error: "Invalid request origin or CSRF token." },
          { status: 403 },
        );
      try {
        await revokeSession(session, env);
      } catch {
        return unavailable();
      }
      const headers = new Headers();
      endSession(headers, url);
      return Response.json({ signedOut: true }, { headers });
    }
    if (url.pathname === "/api/session" && request.method === "GET") {
      const session = await loginSession(request, env).catch(() => undefined);
      if (session === undefined) return unavailable();
      if (!session)
        return Response.json(
          { error: "Sign in with Discord." },
          { status: 401 },
        );
      return Response.json({ csrf: session.csrf });
    }
    if (url.pathname === "/api/servers" && request.method === "GET") {
      let servers: ServerList | null;
      try {
        const session = await loginSession(request, env);
        if (!session)
          return Response.json(
            { error: "Sign in with Discord." },
            { status: 401 },
          );
        if (url.searchParams.get("refresh") === "1")
          await forgetServers(session, env);
        servers = await managedServers(session, env);
      } catch {
        return unavailable();
      }
      if (!servers) return tooManyRequests();
      return Response.json({
        servers,
        installUrl: installUrl(
          env.DISCORD_APPLICATION_ID,
          isSnowflake(url.searchParams.get("guild"))
            ? url.searchParams.get("guild")
            : null,
        ),
      });
    }
    if (url.pathname === "/api/apps" && request.method === "GET") {
      let list: Awaited<ReturnType<typeof listApps>>;
      try {
        const session = await loginSession(request, env);
        if (!session)
          return Response.json(
            { error: "Sign in with Discord." },
            { status: 401 },
          );
        list = await listApps(session, env);
      } catch {
        return unavailable();
      }
      return list ? Response.json(list) : tooManyRequests();
    }
    let auth: Awaited<ReturnType<typeof authenticate>>;
    try {
      auth = await authenticate(request, env);
    } catch {
      return unavailable();
    }
    if (auth === null)
      return Response.json({ error: "Sign in with Discord." }, { status: 401 });
    if (!auth)
      return Response.json(
        { error: "Discord server access required." },
        { status: 403 },
      );
    const guildId = auth.guildId;
    const workshop = env.WORKSHOPS.getByName(guildId);
    await workshop.ensureBootstrapped(guildId);
    const access = await workshop.access(auth.actor);
    const operator = access === "operator";
    const operatorRequired = async () => {
      await forgetServers(auth.session, env);
      return Response.json(
        { error: "Operator access required." },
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
          { error: "Operator access required." },
          { status: 403 },
        );
      // Setting a server up is for managers; the one rank check, before any check in Discord.
      if (setupRoute && !tiers.manager)
        throw new InputError(EDITOR_REFUSED.manager);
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
    if (request.method === "GET" && url.pathname === "/api/dashboard") {
      const manager = (await workshop.accessTiers(auth.actor)).manager;
      const dashboard = !operator
        ? await workshop.schedulingView(auth.actor)
        : manager
          ? await workshop.dashboard(auth.actor, guildId)
          : await workshop.sharpenerDashboard(auth.actor, guildId);
      const [channels, roles] = await Promise.all([
        channelsFor(env, guildId, auth.actor, manager),
        discordRequest<{ id: string; name: string; managed: boolean }[]>(
          "GET",
          `/guilds/${guildId}/roles`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
      ]);
      return Response.json({
        ...dashboard,
        csrf: auth.csrf,
        channels,
        roles:
          roles
            ?.filter((r) => !r.managed && r.id !== guildId)
            .map((r) => ({ id: r.id, name: r.name })) ?? [],
      });
    }
    if (request.method === "GET" && setupRoute) {
      const view = await workshop.setupRead(auth.actor);
      // The page polls while it initialises; the channel and role lists are read only when asked for.
      if (url.searchParams.get("lists") !== "1")
        return Response.json({ ...view, csrf: auth.csrf });
      const [channels, roles] = await Promise.all([
        discordRequest<{ id: string; name: string; type: number }[]>(
          "GET",
          `/guilds/${guildId}/channels`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
        discordRequest<{ id: string; name: string; managed: boolean }[]>(
          "GET",
          `/guilds/${guildId}/roles`,
          undefined,
          env.DISCORD_BOT_TOKEN,
        ),
      ]);
      return Response.json({
        ...view,
        csrf: auth.csrf,
        channels:
          channels
            ?.filter((c) => c.type === 0 || c.type === 5)
            .map((c) => ({ id: c.id, name: c.name })) ?? [],
        roles:
          roles
            ?.filter((r) => !r.managed && r.id !== guildId)
            .map((r) => ({ id: r.id, name: r.name })) ?? [],
      });
    }
    if (request.method === "GET" && settingsRoute) {
      const view = await workshop.settingsRead(auth.actor, guildId);
      const channelList = await channelsFor(
        env,
        guildId,
        auth.actor,
        view.scope === "manager",
      );
      // Roles are for the manager's sections; a sharpener's Posts need channels only.
      if (view.scope !== "manager")
        return Response.json({
          ...view,
          csrf: auth.csrf,
          channels: channelList,
        });
      const roles = await discordRequest<
        { id: string; name: string; managed: boolean }[]
      >("GET", `/guilds/${guildId}/roles`, undefined, env.DISCORD_BOT_TOKEN);
      return Response.json({
        ...view,
        csrf: auth.csrf,
        channels: channelList,
        roles:
          roles
            ?.filter((r) => !r.managed && r.id !== guildId)
            .map((r) => ({ id: r.id, name: r.name })) ?? [],
      });
    }
    if (request.method !== "POST")
      return Response.json({ error: "Method not allowed." }, { status: 405 });
    if (
      !validOrigin(request, env) ||
      !(await validCsrf(request, auth.csrf)) ||
      !request.headers.get("Content-Type")?.startsWith("application/json")
    )
      return Response.json(
        { error: "Invalid request origin or CSRF token." },
        { status: 403 },
      );
    if (url.pathname !== "/api/action" && !settingsRoute && !setupRoute)
      return Response.json({ error: "Not found." }, { status: 404 });
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(await bodyText(request));
    } catch {
      return Response.json({ error: "Invalid request." }, { status: 400 });
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      return Response.json({ error: "Invalid request." }, { status: 400 });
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
    if (payload.action === "equipment-pool")
      return Response.json(
        await connectEquipment(
          auth.actor,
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
    const at = (root: unknown, path: string) =>
      path
        .split(".")
        .reduce<unknown>(
          (node, key) =>
            node && typeof node === "object"
              ? (node as Record<string, unknown>)[key]
              : undefined,
          root,
        );
    const destinations: [SlotId, unknown][] =
      payload.action === "settings"
        ? CHANNEL_SLOTS.flatMap((slot): [SlotId, unknown][] =>
            "settings" in slot.stored &&
            at(payload.settings, slot.stored.settings) !==
              at(stored, slot.stored.settings)
              ? [[slot.id, at(payload.settings, slot.stored.settings)]]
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
    if ("error" in outcome) throw new InputError(outcome.error, outcome.field);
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
  const dmServer = dmGuild(interaction);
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
        privateReply(
          "Couldn’t complete that",
          openSharpen(url.origin),
          "Try again",
        ),
      );
    }
  if (
    !isSnowflake(interaction.guild_id) ||
    !isSnowflake(interaction.channel_id) ||
    !interaction.member
  )
    return Response.json(
      privateReply("Use Sharpen in a server channel", openSharpen(url.origin)),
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
      privateReply(
        "Couldn’t complete that",
        errorControls(interaction.data?.custom_id),
        "Try again",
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
      response = await route(
        head ? new Request(request, { method: "GET" }) : request,
        env,
        ctx,
      );
    } catch (error) {
      // RPC errors preserve the message but not always the original prototype.
      const input =
        error instanceof InputError ||
        (error instanceof Error && error.name === "InputError");
      console.error(JSON.stringify({ event: "request_failed", input }));
      response =
        !input &&
        request.method === "GET" &&
        request.headers.get("Accept")?.includes("text/html")
          ? errorPage(new URL(request.url).origin)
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
    clearPlantedSession(secured.headers, request);
    const immutable =
      response.ok &&
      ["public, max-age=31536000, immutable", MANIFEST_CACHE].includes(
        response.headers.get("Cache-Control") ?? "",
      );
    for (const [name, value] of Object.entries(security))
      if (
        !(immutable && name === "Cache-Control") &&
        !(name === "Content-Security-Policy" && ownPolicy.has(response))
      )
        secured.headers.set(name, value);
    if (secured.headers.get("Content-Type") === "image/svg+xml")
      secured.headers.set(
        "Content-Security-Policy",
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
      );
    const pathname = internalPath(new URL(request.url));
    // The sign-in page at / is not the activity root: only /?frame_id is framed.
    const activityRoot =
      pathname !== "/" || new URL(request.url).searchParams.has("frame_id");
    // The auth host is never framed, by Discord or anyone.
    const framable = hostRole(new URL(request.url).hostname) !== "auth";
    if (
      framable &&
      ((dashboardPage(pathname) && activityRoot) || pathname === "/emojis")
    )
      secured.headers.set(
        "Content-Security-Policy",
        security["Content-Security-Policy"].replace(
          "frame-ancestors 'none'",
          "frame-ancestors 'self' https://discord.com https://ptb.discord.com https://canary.discord.com https://discordapp.com https://ptb.discordapp.com https://canary.discordapp.com",
        ),
      );
    return secured;
  },
} satisfies ExportedHandler<Env>;

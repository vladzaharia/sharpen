import {
  checkedReturn,
  cookie,
  guildActor,
  loginSession,
  managedServers,
  type SignedIn,
  safeReturnPath,
} from "./auth";
import { APPS, type AppId, type AppTeam } from "./core/apps";
import type { Env } from "./env";
import { appUrl, authUrl, publicUrl } from "./hosts";
import type { PlayerIdentity } from "./player/registration";
import { isSnowflake } from "./protocol";
import { SERVER_SIGNATURE } from "./server-link";
import { withGuild } from "./web-routes";

export type AppServer = {
  identity?: PlayerIdentity;
  guildId: string;
  name: string;
  icon: string | null;
  context: string;
  today: boolean;
  teams?: AppTeam[];
};
export type AppList = {
  apps: {
    id: AppId;
    name: string;
    route: string;
    embedded: "frame" | "browser";
    fallback?: true;
    servers: AppServer[];
  }[];
};

/** Servers asked at once. */
const BATCH = 4;

/** The apps the person holds, per server, from live membership; null when the session is over its limit. */
export async function listApps(
  session: SignedIn,
  env: Env,
  guild?: string,
): Promise<AppList | null> {
  const membership = await managedServers(session, env, true);
  if (!membership) return null;
  const servers =
    guild === undefined
      ? membership
      : membership.filter((server) => server.id === guild);
  const apps = APPS.map((app) => ({
    id: app.id,
    name: app.name,
    route: app.route,
    embedded: app.embedded,
    ...(app.fallback ? { fallback: true as const } : {}),
    servers: [] as AppServer[],
  }));
  for (let offset = 0; offset < servers.length; offset += BATCH) {
    const checked = await Promise.all(
      servers.slice(offset, offset + BATCH).map(async (server) => {
        try {
          const actor = await guildActor(session, server.id, env);
          if (!actor) return null;
          return {
            server,
            grants: await env.WORKSHOPS.getByName(server.id).apps(actor),
          };
        } catch {
          // One server that cannot answer leaves the others listed.
          return null;
        }
      }),
    );
    for (const item of checked) {
      if (!item) continue;
      for (const { id, grant } of item.grants.apps)
        apps
          .find((app) => app.id === id)
          ?.servers.push({
            guildId: item.server.id,
            name: item.server.name,
            icon: item.server.icon,
            context: grant.context,
            today: grant.today,
            ...(grant.teams ? { teams: grant.teams } : {}),
            ...(grant.identity ? { identity: grant.identity } : {}),
          });
    }
  }
  return { apps: apps.filter((app) => app.servers.length) };
}

/** Without a server selection, only details shared by the available profiles identify the account. */
export function accountIdentity(
  servers: AppServer[],
): PlayerIdentity | undefined {
  const profiles = servers.flatMap((server) =>
    server.identity ? [server.identity] : [],
  );
  const first = profiles[0];
  if (!first || !profiles.every((profile) => profile.name === first.name))
    return undefined;
  const number = profiles.every((profile) => profile.number === first.number)
    ? first.number
    : "";
  return { name: first.name, number };
}

export async function signedInIdentity(
  request: Request,
  session: SignedIn,
  env: Env,
) {
  const guild =
    new URL(request.url).searchParams.get("guild") ??
    cookie(request, "sharpen_server");
  if (guild !== undefined && !isSnowflake(guild)) return undefined;
  const list = await listApps(session, env, guild).catch(() => null);
  return accountIdentity(
    list?.apps.find((app) => app.id === "player")?.servers ?? [],
  );
}

/** The server the launcher opens: the remembered one, else one with a game or session today, else the first. */
export function pickServer(servers: AppServer[], remembered?: string) {
  return (
    servers.find((server) => server.guildId === remembered) ??
    servers.find((server) => server.today) ??
    servers[0]
  );
}

/**
 * The one routing rule, used by the go and home roots, `/go` (where sign-in ends) and `/apps`.
 * No session: auth, with the way back. A valid `next`: there. Exactly one app besides the fallback: that app; none: the fallback app; in the server to open. Otherwise My apps, which is null when `page` is My apps itself.
 */
export async function landing(
  request: Request,
  env: Env,
  page: "/go" | "/apps",
): Promise<string | null> {
  const url = new URL(request.url);
  const next = checkedReturn(url.searchParams.get("next"));
  const named = url.searchParams.get("guild");
  const guild = isSnowflake(named) ? named : undefined;
  const session = await loginSession(request, env, true).catch(() => null);
  if (!session) {
    // A framed page has no browser session to send anywhere.
    if (
      url.searchParams.has("frame_id") ||
      request.headers.get("Sec-Fetch-Dest") === "iframe"
    )
      return null;
    const sig = url.searchParams.get("sig");
    return authUrl(
      url.origin,
      next ?? safeReturnPath(withGuild(page, guild)),
      guild
        ? { guild, sig: sig && SERVER_SIGNATURE.test(sig) ? sig : undefined }
        : undefined,
    );
  }
  if (next) return publicUrl(next, url.origin);
  const list = await listApps(session, env).catch(() => null);
  const others = list?.apps.filter((item) => !item.fallback) ?? [];
  const app =
    others.length === 1
      ? others[0]
      : others.length === 0
        ? list?.apps[0]
        : undefined;
  const saved = cookie(request, "sharpen_server");
  const server =
    app &&
    pickServer(
      app.servers,
      app.servers.some((item) => item.guildId === guild)
        ? guild
        : isSnowflake(saved)
          ? saved
          : undefined,
    );
  if (app && server) return appUrl(app.route, url.origin, server.guildId);
  return page === "/apps"
    ? null
    : publicUrl(
        withGuild("/apps", guild) + (guild ? "&from=app" : "?from=app"),
        url.origin,
      );
}

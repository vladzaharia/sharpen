import {
  checkedReturn,
  cookie,
  guildActor,
  loginSession,
  lookupBudget,
  managedServers,
  type SignedIn,
  safeReturnPath,
} from "./auth";
import { directAppPath } from "./core/app-selection";
import { APPS, type AppId, type AppTeam } from "./core/apps";
import type { Env } from "./env";
import { authUrl, publicUrl } from "./hosts";
import { sameNumber } from "./people/facts";
import type { PlayerIdentity } from "./player/registration";
import { isSnowflake } from "./protocol";
import { sessionWorkshop } from "./review/access";
import { SERVER_SIGNATURE } from "./server-link";
import type { Actor } from "./settings";
import { serverOf, withGuild } from "./web-routes";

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
  installUrl?: string;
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
  /** Each app's line, for the page that shows them. */
  lines = false,
): Promise<AppList | null> {
  const listed = new Map<string, Actor>();
  const membership = await managedServers(
    session,
    env,
    true,
    (id, _name, _roles, actor) => {
      if (actor) listed.set(id, actor);
    },
  );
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
  // A list reused from a moment ago asks about each of its servers again, on the person's budget.
  const stale = servers.filter((server) => !listed.has(server.id)).length;
  if (
    stale &&
    session.audience !== "review" &&
    !(await lookupBudget(env, session.id).takeLookup(session.id, null, stale))
  )
    return null;
  for (let offset = 0; offset < servers.length; offset += BATCH) {
    const checked = await Promise.all(
      servers.slice(offset, offset + BATCH).map(async (server) => {
        try {
          const actor =
            listed.get(server.id) ??
            (await guildActor(session, server.id, env));
          if (!actor) return null;
          return {
            server,
            grants: await sessionWorkshop(env, session, server.id).apps(
              actor,
              lines,
            ),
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
  const number = profiles.every(
    (profile) =>
      profile.number === first.number ||
      sameNumber(profile.number, first.number),
  )
    ? first.number
    : "";
  return {
    name: first.name,
    number,
    ...(servers.length === 1 && first.jersey && { jersey: first.jersey }),
  };
}

export async function signedInAccount(
  request: Request,
  session: SignedIn,
  env: Env,
) {
  const guild =
    new URL(request.url).searchParams.get("guild") ??
    cookie(request, "sharpen_server");
  if (guild !== undefined && !isSnowflake(guild)) return undefined;
  const list = await listApps(session, env, guild).catch(() => null);
  const servers = list?.apps.find((app) => app.id === "player")?.servers ?? [];
  const selected = servers.find((server) => server.guildId === guild);
  return {
    identity: accountIdentity(servers),
    guild: selected?.guildId,
    server: selected ? { name: selected.name, icon: selected.icon } : undefined,
  };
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
  const { direct, home } = await appLanding(request, env, session, guild);
  if (direct) return publicUrl(direct, url.origin);
  return page === "/apps" ? null : publicUrl(home, url.origin);
}

/** A browser returning from sign-in uses this same decision and its already verified profile. */
export async function appLanding(
  request: Request,
  env: Env,
  session: SignedIn,
  guild?: string,
) {
  const list = await listApps(session, env, guild).catch(() => null);
  const saved = cookie(request, "sharpen_server");
  const direct = directAppPath(
    list?.apps ?? [],
    isSnowflake(saved) ? saved : undefined,
    guild,
  );
  const profiles = list?.apps.find((app) => app.id === "player")?.servers;
  const picked = direct ? serverOf(direct).guild : guild;
  return {
    direct,
    home: withGuild("/apps", guild) + (guild ? "&from=app" : "?from=app"),
    identity: picked
      ? profiles?.find((profile) => profile.guildId === picked)?.identity
      : profiles?.length === 1
        ? profiles[0]?.identity
        : undefined,
  };
}

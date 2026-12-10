import {
  cookie,
  guildActor,
  loginSession,
  managedServers,
  type SignedIn,
} from "./auth";
import { APPS, type AppId, type AppTeam } from "./core/apps";
import type { Env } from "./env";
import { isSnowflake } from "./protocol";

export type AppServer = {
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
    servers: AppServer[];
  }[];
  /** Servers where the person has dashboard access. */
  dashboard: string[];
};

/** Servers asked at once. */
const BATCH = 4;

/** The apps the person holds, per server, from live membership; null when the session is over its limit. */
export async function listApps(
  session: SignedIn,
  env: Env,
): Promise<AppList | null> {
  const servers = await managedServers(session, env, true);
  if (!servers) return null;
  const dashboard: string[] = [];
  const apps = APPS.map((app) => ({
    id: app.id,
    name: app.name,
    route: app.route,
    embedded: app.embedded,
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
      if (item.grants.dashboard) dashboard.push(item.server.id);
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
          });
    }
  }
  return { apps: apps.filter((app) => app.servers.length), dashboard };
}

/** The server the launcher opens: the remembered one, else one with a game or session today, else the first. */
export function pickServer(servers: AppServer[], remembered?: string) {
  return (
    servers.find((server) => server.guildId === remembered) ??
    servers.find((server) => server.today) ??
    servers[0]
  );
}

/** Where `/apps` sends a signed-in browser straight away: the only app, in the server to open. */
export async function appsEntry(
  request: Request,
  env: Env,
): Promise<string | null> {
  const session = await loginSession(request, env).catch(() => null);
  if (!session) return null;
  const list = await listApps(session, env).catch(() => null);
  if (list?.apps.length !== 1) return null;
  const app = list.apps[0];
  if (!app) return null;
  // A server named by the link wins, but only among the servers this person can use.
  const named = new URL(request.url).searchParams.get("guild");
  const saved = cookie(request, "sharpen_server");
  const server = pickServer(
    app.servers,
    app.servers.some((item) => item.guildId === named)
      ? (named ?? undefined)
      : isSnowflake(saved)
        ? saved
        : undefined,
  );
  return server ? `${app.route}?guild=${server.guildId}` : null;
}

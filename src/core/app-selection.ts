import type { AppDefinition } from "./apps";

type Server = { guildId: string; today: boolean };
type App = Pick<AppDefinition, "route" | "embedded" | "fallback"> & {
  servers: readonly Server[];
};

/** An explicit server is binding. Only unscoped visits may use the last server or today’s activity. */
export function pickServer<T extends Server>(
  servers: readonly T[],
  remembered?: string,
  requested?: string,
) {
  if (requested) return servers.find((server) => server.guildId === requested);
  return (
    servers.find((server) => server.guildId === remembered) ??
    servers.find((server) => server.today) ??
    servers[0]
  );
}

/** Choose an app for a direct launch. Explicit visits to My apps bypass this decision. */
export function directAppPath(
  apps: readonly App[],
  remembered?: string,
  requested?: string,
  embedded = false,
): string | undefined {
  const available = requested
    ? apps.filter((app) =>
        app.servers.some((server) => server.guildId === requested),
      )
    : apps;
  const primary = available.filter((app) => !app.fallback);
  const choices = primary.length ? primary : available;
  const app = choices[0];
  if (choices.length !== 1 || !app || (embedded && app.embedded !== "frame"))
    return undefined;
  const server = pickServer(app.servers, remembered, requested);
  return server && `${app.route}?guild=${server.guildId}`;
}

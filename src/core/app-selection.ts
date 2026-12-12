import type { AppDefinition } from "./apps";

type Server = { guildId: string; today: boolean };
type App = Pick<AppDefinition, "route" | "embedded" | "fallback"> & {
  servers: readonly Server[];
};

/** Prefer the requested server, then the last one used, then one with activity today. */
export function pickServer<T extends Server>(
  servers: readonly T[],
  remembered?: string,
  requested?: string,
) {
  return (
    servers.find((server) => server.guildId === requested) ??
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
  const inServer = requested
    ? apps.filter((app) =>
        app.servers.some((server) => server.guildId === requested),
      )
    : [];
  const available = inServer.length ? inServer : apps;
  const primary = available.filter((app) => !app.fallback);
  const choices = primary.length ? primary : available;
  const app = choices[0];
  if (choices.length !== 1 || !app || (embedded && app.embedded !== "frame"))
    return undefined;
  const server = pickServer(app.servers, remembered, requested);
  return server && `${app.route}?guild=${server.guildId}`;
}

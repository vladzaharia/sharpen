/** Prefer the requested server, then the last one used, then one with activity today. */
export function pickServer<T extends { guildId: string; today: boolean }>(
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

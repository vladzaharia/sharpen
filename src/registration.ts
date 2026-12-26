import { commands } from "./commands.ts";

export async function setupDiscordRequest<T>(
  path: string,
  token: string,
  options: RequestInit,
  request: typeof fetch = fetch,
  pause = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    const response = await request(`https://discord.com/api/v10${path}`, {
      ...options,
      headers: {
        Authorization: `Bot ${token}`,
        "Content-Type": "application/json",
        ...options.headers,
      },
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 429 && attempt < 5) {
      const limit = (await response.json()) as { retry_after?: number };
      const seconds =
        typeof limit.retry_after === "number" &&
        Number.isFinite(limit.retry_after)
          ? limit.retry_after
          : 1;
      await pause(Math.max(100, seconds * 1000));
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Discord returned ${response.status}`);
    }
    return response.status === 204 ? null : ((await response.json()) as T);
  }
}

export const retiredCommands = [
  "register",
  "teams",
  "sharpen-panel",
  "hollow-request",
  "hollows",
  "sharpen-stats",
  "sharpen-profile",
  "sharpen-setup",
  "sharpen-settings",
];

export async function registerCommands(
  applicationId: string,
  token: string,
  guildId?: string,
  request: typeof fetch = fetch,
  pause = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
) {
  const path = guildId
    ? `/applications/${applicationId}/guilds/${guildId}/commands`
    : `/applications/${applicationId}/commands`;
  for (const command of commands) {
    await setupDiscordRequest(
      path,
      token,
      { method: "POST", body: JSON.stringify(command) },
      request,
      pause,
    );
  }

  const existing = await setupDiscordRequest<
    { id: string; name: string; type: number }[]
  >(path, token, { method: "GET" }, request, pause);
  if (!Array.isArray(existing))
    throw new Error("Invalid command list from Discord");
  for (const command of existing)
    if (command.type === 1 && retiredCommands.includes(command.name))
      await setupDiscordRequest(
        `${path}/${command.id}`,
        token,
        { method: "DELETE" },
        request,
        pause,
      );
}

/**
 * The event Discord sends when Sharpen is added to a server: its address, and what
 * the install link asks for. Returns the status Discord reads back, 2 when on.
 */
export async function registerEvents(
  token: string,
  address: string,
  permissions: bigint,
  request: typeof fetch = fetch,
  pause?: (milliseconds: number) => Promise<void>,
) {
  type Application = {
    event_webhooks_status?: number;
    integration_types_config?: Record<string, unknown>;
  };
  const call = (options: RequestInit) =>
    setupDiscordRequest<Application>(
      "/applications/@me",
      token,
      options,
      request,
      pause,
    );
  const install = {
    scopes: ["bot", "applications.commands"],
    permissions: permissions.toString(),
  };
  const current = await call({ method: "GET" });
  const changed = await call({
    method: "PATCH",
    body: JSON.stringify({
      event_webhooks_url: address,
      event_webhooks_status: 2,
      event_webhooks_types: ["APPLICATION_AUTHORIZED"],
      // The other install context, where one is set, stays as it is.
      integration_types_config: {
        ...current?.integration_types_config,
        "0": { oauth2_install_params: install },
      },
      // The default link in Discord asks for the same.
      install_params: install,
    }),
  });
  return changed?.event_webhooks_status;
}

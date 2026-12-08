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
}

import type { Mock } from "vitest";

export interface DiscordPerson {
  id: string;
  username: string;
  avatar?: string | null;
  /** An address Discord reports as the person's own. */
  email?: string;
}

/** Answers Discord's token and user endpoints on the test's outbound mock. Every other URL rejects. */
export function fakeDiscord(
  outbound: Mock,
  person: DiscordPerson,
  options: { token?: "ok" | "fail" } = {},
): { calls: { url: string; body?: URLSearchParams }[] } {
  const calls: { url: string; body?: URLSearchParams }[] = [];
  outbound.mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : undefined;
      const url = String(request?.url ?? input);
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      const raw =
        init?.body ?? (request ? await request.clone().text() : undefined);
      const body = raw ? new URLSearchParams(String(raw)) : undefined;
      if (method === "POST" && url === "https://discord.com/api/oauth2/token") {
        calls.push({ url, body });
        if (options.token === "fail")
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({
          access_token: "discord-access-token",
          token_type: "Bearer",
          expires_in: 604_800,
          scope: "identify",
        });
      }
      if (
        method === "GET" &&
        (url === "https://discord.com/api/users/@me" ||
          url === "https://discord.com/api/users/%40me" ||
          url === "https://discord.com/api/v10/users/@me")
      ) {
        calls.push({ url });
        return Response.json({
          id: person.id,
          username: person.username,
          avatar: person.avatar ?? null,
          discriminator: "0",
          global_name: person.username,
          ...(person.email ? { email: person.email, verified: true } : {}),
        });
      }
      throw new Error("Unexpected network request in test");
    },
  );
  return { calls };
}

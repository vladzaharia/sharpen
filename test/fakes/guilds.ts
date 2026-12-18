import type { Mock } from "vitest";

export interface FakeGuild {
  id: string;
  ownerId?: string;
  roles?: { id: string; permissions: string }[];
  /** User ID to the role IDs that member holds. */
  members: Record<string, string[]>;
}

/** Answers member, roles and guild reads on the test's outbound mock, by path suffix. Every other URL rejects. */
export function fakeGuilds(outbound: Mock, guilds: FakeGuild[]): void {
  outbound.mockImplementation(async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const [, guildId, kind, userId] =
      /\/guilds\/(\d+)(?:\/(members|roles)(?:\/(\d+))?)?$/.exec(url.pathname) ??
      [];
    const guild = guilds.find((candidate) => candidate.id === guildId);
    if (!guild) throw new Error("Unexpected network request");
    if (kind === "members" && userId) {
      const roles = guild.members[userId];
      return roles
        ? Response.json({ roles, user: { username: "Skater" } })
        : Response.json(
            { message: "Unknown Member", code: 10007 },
            { status: 404 },
          );
    }
    if (kind === "roles")
      return Response.json([
        { id: guild.id, permissions: "0" },
        ...(guild.roles ?? []),
      ]);
    if (!kind)
      return Response.json({
        owner_id: guild.ownerId ?? "100000000000000099",
        name: "Club",
      });
    throw new Error("Unexpected network request");
  });
}

import { useQuery } from "@tanstack/react-query";
import type { Team } from "../../../src/profiles";
import { get, type Teams, workspaceKey } from "../../client";
import type { Suggestion } from "../../team-links";
import { useWorkspace } from "../../workspace";

export type TeamDialogKind =
  | { kind: "roles" | "channel"; team: Team; preselect?: string }
  | { kind: "accept"; items: Suggestion[]; team: Team }
  | { kind: "suggestions" };

/** `fresh` reads Discord's channels and roles again. */
export async function readTeams(
  guild: string,
  signal?: AbortSignal,
  fresh = false,
) {
  const data = await get<Teams & { guildId?: string }>("/api/teams", {
    guild,
    values: fresh ? { fresh: "1" } : undefined,
    signal,
  });
  if (data.guildId && data.guildId !== guild)
    throw new Error("Teams unavailable.");
  return data;
}

export function useTeams() {
  const { guild } = useWorkspace();
  return useQuery({
    queryKey: [...workspaceKey(guild), "teams"],
    queryFn: ({ signal }) => readTeams(guild, signal),
  });
}

export function linkOf(data: Teams, team: Team) {
  return (
    data.links.find((link) => link.id === team.id) ?? {
      id: team.id,
      channelId: null,
      channelConflict: null,
      roles: [],
      stamp: "",
      posts: 0,
      thread: null,
      effective: null,
      unadded: [],
    }
  );
}

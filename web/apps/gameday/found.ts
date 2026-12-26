import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Entry } from "../../../src/shell/directory";
import type { GamedayHome } from "../../../src/team/gameday-home";
import type { Search } from "../../router";
import { playersQuery } from "./data";
import { subGame, useSubsRead } from "./sub-queue";

/** The team's players and its sub list, for Find anything, by name or number.
 * Only what the app already holds: nothing is read for it. */
export function useFound(
  guild: string,
  team: string | undefined,
  home: GamedayHome | undefined,
  link: (path: string, values?: Search) => string,
): Entry[] {
  const roster = useQuery({
    ...playersQuery(guild, team ?? ""),
    enabled: false,
  }).data;
  const subs = useSubsRead(
    guild,
    team ?? "",
    (home && subGame(home)?.id) || null,
    false,
  ).data;
  return useMemo(() => {
    const found = new Map<string, Entry>();
    const add = (
      person: { personId: string; name: string },
      number: string,
      page: "players" | "subs",
    ) => {
      if (found.has(person.personId)) return;
      found.set(person.personId, {
        id: `person-${person.personId}`,
        group: "team",
        name: person.name,
        sign: `plate:${number}`,
        to: link(`/apps/gameday/team/${page}`, { player: person.personId }),
        ...(page === "subs" && { fact: { text: "Sub" } }),
      });
    };
    for (const group of roster?.groups ?? [])
      for (const player of group.players) add(player, player.number, "players");
    for (const sub of subs?.list ?? []) add(sub, sub.numeral, "subs");
    return [...found.values()];
  }, [roster, subs, link]);
}

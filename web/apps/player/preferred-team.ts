import { useMemo, useState } from "react";
import { rememberRun, runKey, storedRun } from "../run";
import type { PlayerMe, Read } from "./api";

type Owner = Pick<
  Read<PlayerMe>,
  "personId" | "guildId" | "teams" | "timeZone" | "serverClock"
>;
const teamKey = (me: Pick<Owner, "personId" | "guildId">) =>
  runKey("player", `club-${me.personId}`, me.guildId);

export const ALL_TEAMS = { id: "all", name: "All teams" };

/** The default for team tools never hides a commitment from Home. */
export function preferredTeam(me?: Owner) {
  return me?.personId
    ? storedRun(
        teamKey(me),
        (id) => me.teams.find((team) => team.id === id),
        me.timeZone,
        me.serverClock,
      )
    : undefined;
}

export function usePreferredTeam(me?: Owner) {
  const key = me?.personId ? teamKey(me) : undefined;
  const stored = useMemo(() => preferredTeam(me), [me]);
  // The selection also works when this window disallows storage.
  const [pick, choose] = useState<{ key: string; id?: string }>();
  return {
    preferred:
      key && pick?.key === key
        ? me?.teams.find((team) => team.id === pick.id)
        : stored,
    select(id?: string) {
      if (!key || !me) return;
      choose({ key, id });
      rememberRun(key, id, me.timeZone, me.serverClock);
    },
  };
}

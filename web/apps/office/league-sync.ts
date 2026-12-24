import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "../../../packages/ui/src";
import { useRosterDenial } from "../../office-roster";
import { type ServerClock, useSessionClock } from "../../session-clock";
import { plural } from "../../team/format";
import { useScheduleWrite } from "../../team/schedule";
import { useWorkspace } from "../../workspace";
import type { LeagueData, LeagueTeam } from "./league-changes";

export type LeagueRead = LeagueData & { serverClock: ServerClock };

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Couldn’t do that. Try again.";

/** Asks the league again, for one team or for all that may ask now. */
export function useLeagueSync(data: LeagueRead | undefined) {
  const { guild } = useWorkspace();
  const write = useScheduleWrite(guild, data?.csrf ?? "", "team-league");
  const denied = useRosterDenial(guild, "team-league");
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState<string>();
  const sending = useRef(false);
  const teams = data?.teams ?? [];
  const now = useSessionClock(
    teams.flatMap((team) =>
      team.syncOpensAt === null ? [] : [{ startsAt: team.syncOpensAt }],
    ),
    data?.timeZone,
    data?.serverClock,
  );
  const cooling = (team: LeagueTeam) =>
    team.syncOpensAt !== null && team.syncOpensAt > now;
  const able = data?.features.sync ? teams.filter((team) => team.canSync) : [];
  const ready = able.filter((team) => !data?.paused && !cooling(team));
  const available = useRef(new Set<string>());
  useLayoutEffect(() => {
    available.current = new Set(ready.map((team) => team.id));
    return () => available.current.clear();
  }, [ready]);
  const checking = all || write.isPending;

  const one = (team: LeagueTeam) => {
    if (!available.current.has(team.id) || sending.current || write.isPending)
      return;
    setAsked(team.id);
    write.mutate(
      { action: "sync-now", teamId: team.id },
      {
        onSuccess: () =>
          toast(`Checking the league for ${team.name}.`, "neutral"),
        onError: (error) => toast(message(error), "error"),
        onSettled: () => setAsked(undefined),
      },
    );
  };

  // Each team has its own cooldown. Stop on an access refusal, or if the
  // manager changes clubs while this list of requests is in progress.
  const every = async () => {
    if (sending.current || write.isPending || !ready.length) return;
    sending.current = true;
    setAll(true);
    let started = 0;
    let refusal = "";
    try {
      for (const team of ready) {
        if (!available.current.has(team.id)) continue;
        setAsked(team.id);
        try {
          await write.mutateAsync({ action: "sync-now", teamId: team.id });
          started++;
        } catch (error) {
          if (denied(error)) return;
          refusal ||= `${team.name} · ${message(error)}`;
        }
      }
      if (started)
        toast(`Checking the league for ${plural(started, "team")}.`, "neutral");
      if (refusal) toast(refusal, "error");
    } finally {
      sending.current = false;
      setAll(false);
      setAsked(undefined);
    }
  };
  return {
    now,
    cooling,
    checking,
    asked,
    one,
    every,
    canSync: (team: LeagueTeam) => able.includes(team),
    isReady: (team: LeagueTeam) => ready.includes(team),
    able: able.length > 0,
    ready: ready.length > 0,
  };
}
export type LeagueSync = ReturnType<typeof useLeagueSync>;

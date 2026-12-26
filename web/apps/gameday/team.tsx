import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { SIDE } from "../../shell/history";
import { scopedSearch } from "../../workspace";
import { rememberRun, runKey, storedRun } from "../run";
import { rallySelection } from "./calendar-search";
import type { Today } from "./ops";

type Team = Today["teams"][number];

/** Sides that name a game or a player of one team: they close when the team changes. */
const OF_ONE_TEAM = ["find-sub", "player", "notices"];

/**
 * The team Game Day shows: `team=` in the address, else the one picked last
 * (remembered for the day, as the app remembers a run), else the first of the person's teams.
 */
export function useTeam(
  teams: Team[] | undefined,
  guild: string,
  timeZone?: string,
) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { view, gameId } = useParams({ strict: false });
  const key = runKey("gameday", "team", guild);
  const list = useMemo(() => teams ?? [], [teams]);
  const remembered = useMemo(
    () =>
      list.length
        ? storedRun(
            key,
            (target) =>
              list.find(
                (team) => team.id === (target as { teamId?: string })?.teamId,
              )?.id,
            timeZone,
          )
        : undefined,
    [key, list, timeZone],
  );
  // Never silently substitute a different team for a shared link.
  const id = search.team ?? remembered ?? list[0]?.id;
  const select = useCallback(
    (next: string) => {
      rememberRun(key, { teamId: next }, timeZone);
      void navigate({
        // A seat belongs to one game. Choose the next game from the new team's Home.
        replace: true,
        to: gameId || view === "find-sub" ? "/apps/gameday" : ".",
        search: scopedSearch(search, guild, {
          ...(view === "calendar" && rallySelection(search)),
          ...(OF_ONE_TEAM.includes(
            String(search[SIDE]).split("/")[0] ?? "",
          ) && {
            [SIDE]: undefined,
          }),
          team: next,
        }),
      } as never);
    },
    [guild, key, navigate, search, timeZone, view, gameId],
  );
  return { team: list.find((item) => item.id === id), teams: list, select };
}

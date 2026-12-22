import { useQuery } from "@tanstack/react-query";
import { useWorkspace } from "../../../workspace";
import { personQuery } from "../api";
import { scoreOf } from "../next/words";
import { dateShort, opponentTeam, ownTeam } from "../shared";
import type { Facts } from "./cards";
import { goalSteps } from "./goals";
import { isWhole } from "./lead";
import { useView } from "./view";

/** What the story and the pictures of this final can show. Null until there is a score. */
export function useFacts(): Facts | null {
  const { data, me, team } = useView();
  const { guild } = useWorkspace();
  const { game, played } = data;
  const personId = team ? me?.personId : undefined;
  const profile = useQuery({
    ...personQuery(guild, personId ?? ""),
    enabled: !!personId,
  }).data;
  const score = scoreOf(game);
  if (!score) return null;
  const all = team && played ? goalSteps(played) : [];
  const steps = isWhole(all, score, !!game.result?.decidedIn) ? all : [];
  const goalie = played?.goalies.find(
    (row) => personId && row.personId === personId,
  );
  const mine =
    goalie ??
    played?.skaters.find((row) => personId && row.personId === personId);
  const stats = profile?.stats.find(({ teamId }) => teamId === game.teamId);
  const keeps = !!game.myLine?.goalie;
  const counted =
    stats && (keeps ? stats.line.goalieGames : stats.line.games) > 0;
  return {
    us: ownTeam(game),
    them: opponentTeam(game),
    score,
    date: dateShort(game.startsAt, game.timeZone),
    steps,
    scorers: [
      ...new Set(all.flatMap(({ ours }) => (ours ? [ours.scorer] : []))),
    ],
    me: { first: me?.name?.split(" ")[0], numeral: mine?.numeral },
    // Without every goal nobody knows what the score was after mine.
    goal: steps.find(({ ours }) => ours?.mine),
    night:
      team && game.myLine && !game.mark
        ? {
            mvp: !!personId && game.result?.mvpPersonId === personId,
            line: game.myLine,
            savePct: goalie?.savePct,
          }
        : undefined,
    season:
      counted && !game.mark
        ? {
            line: stats.line,
            goalie: keeps,
            games: (profile?.lastGames ?? [])
              .filter(
                (row) => row.teamId === game.teamId && row.goalie === keeps,
              )
              .sort((a, b) => a.startsAt - b.startsAt)
              .slice(-11),
          }
        : undefined,
  };
}

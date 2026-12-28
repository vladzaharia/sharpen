import type { GameState } from "./clock";
import type { CrestTeam } from "./crest";

/** Keep the home club on the left, including its score. Without a recorded
 * side the reader's club comes first and the venue stays unqualified. */
export function gameMatchup({
  team,
  opponent,
  home,
  status,
  result,
}: {
  team: CrestTeam;
  opponent: CrestTeam | null;
  home?: boolean | null;
  status?: string;
  result?: {
    goalsFor: number | null;
    goalsAgainst: number | null;
    decidedIn?: string | null;
    unofficial?: boolean;
    forfeit?: boolean;
  } | null;
}) {
  const away = opponent && home === false;
  const side =
    !opponent || home == null
      ? undefined
      : home
        ? ("home" as const)
        : ("away" as const);
  const score =
    result && opponent
      ? {
          left: away ? result.goalsAgainst : result.goalsFor,
          right: away ? result.goalsFor : result.goalsAgainst,
          decidedIn: result.decidedIn,
          unofficial: result.unofficial,
        }
      : null;
  const state: GameState =
    status === "cancelled" || status === "postponed"
      ? status
      : status === "forfeit" || result?.forfeit
        ? "forfeit"
        : status === "final" || (score?.left != null && score.right != null)
          ? "final"
          : status === "started" || status === "ended"
            ? status
            : "scheduled";
  return {
    left: away ? opponent : team,
    right: away ? team : opponent,
    side,
    score,
    state,
  };
}

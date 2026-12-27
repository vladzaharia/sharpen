import { OPPONENT_FALLBACK } from "../../../src/copy";
import { resultWords } from "../../../src/core/results";
import { gameMatchup, gameTime } from "../../brand";
import { plural } from "../../team/format";
import type { Home } from "./data";

/** The skaters who are in, one count on every page. The goalie is told apart. */
export const skatersWords = ({ skaters }: { skaters: number }) =>
  `${plural(skaters, "skater")} in`;

export const lineupWords = (
  lineup: Home["upcoming"][number]["standing"]["lineup"],
) =>
  lineup === "published"
    ? "Lineup published"
    : lineup === "draft"
      ? "Draft lineup"
      : "No lineup yet";

export function gameOutcome(
  game: Pick<
    Home["played"][number],
    "kind" | "opponent" | "status" | "result" | "startsAt" | "endsAt"
  >,
  team: { name: string },
  now: number,
  timeZone: string,
) {
  // The list names only the opponent. Put our tally first at either rink.
  const timing = gameTime({
    ...gameMatchup({
      team,
      opponent:
        game.kind === "practice"
          ? null
          : { name: game.opponent || OPPONENT_FALLBACK },
      status: game.status,
      result: game.result,
    }),
    startsAt: game.startsAt,
    endsAt: game.endsAt,
    now,
    timeZone,
    practice: game.kind === "practice",
  });
  return [
    timing.score &&
      resultWords(Number(timing.score.left), Number(timing.score.right), {
        ...game.result,
        status: game.status,
      }),
    timing.unofficial && "Unofficial",
    !timing.score && timing.label,
  ]
    .filter(Boolean)
    .join(" · ");
}

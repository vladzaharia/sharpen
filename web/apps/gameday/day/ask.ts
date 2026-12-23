import { goalieMissing } from "../jobs";
import type { Game } from "../ops";
import { askingNow, askWindow, useAskClock } from "../sub-parts";
import { type Candidate, useSubsRead } from "../sub-queue";

export type GoalieAsk = {
  /** Too close to the game to ask anyone. */
  closed: boolean;
  /** Seconds until then. */
  left: number;
  /** Who can play, best first. Missing until it is read. */
  can?: (Candidate & { number?: string })[];
  /** Whose turn it is, when somebody is being asked. */
  asking?: string;
  /** Said yes, and stands nowhere yet. */
  winner?: string;
};

/** Only a goal without a goalie reads the list of candidates and whose turn it is. */
export function useGoalieAsk(game: Game, beforeStart: boolean): GoalieAsk {
  const enabled = beforeStart && goalieMissing(game);
  const read = useSubsRead(game.guildId, game.teamId, game.id, enabled);
  const data = read.error ? undefined : read.data;
  const { now, startTime } = useAskClock(
    game.startsAt,
    game.serverClock,
    read.data,
  );
  const { stops, closed } = askWindow(
    startTime,
    now,
    game.timeZone,
    read.data?.game?.scheduled,
  );
  const asks = data?.asks.filter(({ kind }) => kind === "goalie");
  const live = asks?.find(({ state }) => state === "asking");
  const winner = asks?.findLast(({ state }) => state === "filled")?.acceptedBy;
  const stands =
    winner &&
    !live &&
    !game.answers.some(
      ({ personId, status }) => personId === winner.personId && status !== "in",
    );
  const numbers = new Map([
    ...[...(data?.addable ?? []), ...(data?.list ?? [])].map(
      ({ personId, numeral }) => [personId, numeral] as const,
    ),
    ...game.people.map(({ id, number }) => [id, number ?? ""] as const),
  ]);
  return {
    closed,
    left: stops - now,
    can: data?.candidates.goalie
      .filter(({ off }) => !off)
      .map((one) => ({ ...one, number: numbers.get(one.personId) })),
    ...(live &&
      !closed && { asking: askingNow(live, stops, game.timeZone, now) }),
    ...(stands && { winner: winner.name }),
  };
}

import { goalieMissing } from "../jobs";
import type { Game } from "../ops";
import { askingNow, askWindow, useAskClock } from "../sub-parts";
import { type Candidate, useSubsRead } from "../sub-queue";

type Asked = { personId: string; name: string; number?: string };
export type GoalieAsk = {
  /** Too close to the game to ask anyone. */
  closed: boolean;
  now: number;
  /** Seconds until then. */
  left: number;
  /** Who can play, best first. Missing until it is read. */
  can?: (Candidate & { number?: string })[];
  /** The list of who can play did not come. */
  failed: boolean;
  /** Whose turn it is, when somebody is being asked. */
  asking?: string;
  /** The ask that is out, whose turn it is and until when he can answer. */
  live?: {
    askId: string;
    up?: { personId: string; name: string; until: number; number?: string };
    next?: Asked;
    /** A second goalie asked beside the one up. */
    too?: Asked;
    /** Who could be asked beside the one up: the next in line, else the best not yet asked. */
    also?: Asked;
  };
  /** Said yes, and stands nowhere yet. */
  winner?: Asked;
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
  const who = (one?: { personId: string; name: string }) =>
    one && {
      personId: one.personId,
      name: one.name,
      number: numbers.get(one.personId),
    };
  const up =
    live?.current && live.current.until > now
      ? {
          ...live.current,
          until: Math.min(stops, live.current.until),
          number: numbers.get(live.current.personId),
        }
      : undefined;
  const can = data?.candidates.goalie
    .filter(({ off }) => !off)
    .map((one) => ({ ...one, number: numbers.get(one.personId) }));
  const second =
    up &&
    live?.askedPeople.find(
      ({ personId, state }) => state === "asked" && personId !== up.personId,
    );
  const also =
    up &&
    !second &&
    (live?.next[0] ??
      can?.find(
        ({ personId }) =>
          !live?.askedPeople.some((one) => one.personId === personId),
      ));
  return {
    closed,
    now,
    left: stops - now,
    can,
    failed: Boolean(read.error),
    ...(live &&
      !closed && {
        asking: askingNow(live, stops, game.timeZone, now),
        live: {
          askId: live.askId,
          up,
          next: who(live.next[0]),
          too: who(second || undefined),
          also: who(also || undefined),
        },
      }),
    ...(stands && { winner: who(winner) }),
  };
}

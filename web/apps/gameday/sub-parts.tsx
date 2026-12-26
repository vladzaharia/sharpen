import {
  ASKING_EVERYONE,
  askBy,
  askingWho,
  SUB_ASK_GONE,
  SUB_DISCARD,
  SUB_HELD,
} from "../../../src/copy";
import { ASK_STOP_BEFORE, askStep } from "../../../src/team/timing";
import { deadlineMinutes } from "../../brand";
import { type ServerClock, useSessionClock } from "../../session-clock";
import { clock, dayLabel } from "../../team/format";
import { Button, Notice } from "../../ui";
import type { Op } from "../queue-store";
import type { AskLine, SubsRead } from "./sub-queue";

/** On resume the game and the sub list refresh independently. Whichever
 * arrives first must be able to close an ask, even for an unchanged game. */
export function useAskClock(
  startsAt: number,
  gameClock: ServerClock | undefined,
  bench:
    | (Pick<SubsRead, "timeZone" | "game"> & { serverClock?: ServerClock })
    | undefined,
) {
  const newer =
    bench?.serverClock &&
    bench.serverClock.serverSeconds >= (gameClock?.serverSeconds ?? -Infinity);
  const sample = newer ? bench.serverClock : gameClock;
  const now = Math.floor(useSessionClock([], bench?.timeZone, sample, 1));
  return {
    now,
    sample,
    startTime: newer && bench.game ? bench.game.startsAt : startsAt,
  };
}

/** The last ordered turn can be shorter than the normal step. Both modes close together. */
export function askWindow(
  startsAt: number,
  now: number,
  zone: string,
  scheduled = true,
) {
  const stops = startsAt - ASK_STOP_BEFORE;
  const minutes = scheduled ? deadlineMinutes(stops, now) : 0;
  const step = askStep(startsAt, now);
  const until = whenWords(stops, zone, now);
  const left =
    minutes <= 60
      ? `${minutes} minute${minutes === 1 ? "" : "s"} left to ask`
      : askBy(until);
  return {
    stops,
    step,
    lastTurn: stops - now <= step,
    until,
    closed: minutes === 0,
    left: minutes ? left : SUB_ASK_GONE,
  };
}

export function askingNow(
  { current }: AskLine,
  stops: number,
  zone: string,
  now: number,
) {
  if (!current) return ASKING_EVERYONE;
  const until = Math.min(stops, current.until);
  return until > now
    ? askingWho(current.name, whenWords(until, zone, now))
    : "Turn ended";
}

/** "9:40 AM" today, "Thu 9:45 PM" on another day, in the server's zone. */
export function whenWords(seconds: number, zone: string, now: number) {
  const day = (at: number) => dayLabel(at, Date.now() / 1000, zone);
  const same = day(seconds) === day(now);
  return same
    ? clock(seconds, zone)
    : `${day(seconds).split(" ")[0]} ${clock(seconds, zone)}`;
}

export function UnclaimedSubs() {
  return (
    <Notice tone="warning">
      Some earlier changes have no account. Check the list and make them again.
    </Notice>
  );
}

/** A change the server refused to take back from the queue: said once, with the way to drop it. */
export function HeldNotice({
  ops,
  held,
  discard,
}: {
  ops: Op[];
  held: string | null;
  discard: (ids: string[]) => void;
}) {
  const mine = ops.filter((op) => op.opId === held);
  if (!mine.length) return null;
  return (
    <div className="gd-subs-held">
      <Notice tone="warning">{SUB_HELD}</Notice>
      <Button variant="quiet" onClick={() => discard(ops.map((op) => op.opId))}>
        {SUB_DISCARD}
      </Button>
    </div>
  );
}

import { Temporal } from "@js-temporal/polyfill";
import { useCallback, useContext, useMemo } from "react";

import { useSessionClock } from "../../../session-clock";
import { useRemembered } from "../../../shell/memory";
import { useWorkspace } from "../../../workspace";
import { awayZone } from "../../calendar/dates";
import { AnswersContext, useStanding, withSaid } from "../answers";
import type { PlayerGameRow, PlayerHome, PlayerMe, Read } from "../api";
import {
  comingUp,
  deadlines,
  type Kept,
  type OfferJob,
  type StrideJob,
  type SubJob,
  strideJobs,
  withHeld,
} from "../jobs";
import { useTripOf } from "../trip";
import type { Home } from "./context";
import { useHome } from "./context";

const NONE: Kept = {};
export const useKept = () => {
  const { guild } = useWorkspace();
  return useRemembered<Kept>(`stride.kept.${guild}`, NONE);
};

/** What the jobs are made from, for Next and the bar alike: Home with the answers that still
 * wait, on a clock that runs. */
export function useJobsRead<Home extends Read<PlayerHome>>(
  data: Home | undefined,
  ops: Parameters<typeof withSaid>[1],
) {
  const said = useStanding(data, ops);
  const read = useMemo(() => data && withSaid(data, said), [data, said]);
  const now = Math.floor(
    useSessionClock(
      read ? deadlines(read).map((startsAt) => ({ startsAt })) : [],
      data?.timeZone,
      data?.serverClock,
      30,
    ),
  );
  return { read: read as Home, now };
}

type Placed = { startsAt: number; timeZone?: string };

/** Next at the reader's own clock, and the zone of each game whose rink keeps another. */
function atMyClock(home: Read<PlayerHome>) {
  const mine = Temporal.Now.timeZoneId();
  const rinks = new Map<string, string>();
  const moved = <T extends Placed>(one: T): T =>
    awayZone(one.startsAt, one.timeZone ?? home.timeZone)
      ? { ...one, timeZone: mine }
      : one;
  const game = <T extends PlayerGameRow>(one: T): T => {
    const here = moved(one);
    if (here !== one) rinks.set(one.id, one.timeZone);
    return here;
  };
  const inside = <T extends object>(one: T): T => {
    const has = one as {
      game?: PlayerGameRow;
      event?: Placed;
      ask?: { game: PlayerGameRow };
      events?: Placed[];
    };
    return {
      ...one,
      ...(has.ask && { ask: { ...has.ask, game: game(has.ask.game) } }),
      ...(has.events && { events: has.events.map(moved) }),
      ...(has.game && { game: game(has.game) }),
      ...(has.event && { event: moved(has.event) }),
    };
  };
  const data = {
    ...home,
    hero: home.hero && inside(home.hero),
    stream: home.stream.map(inside),
    lastGame: home.lastGame && game(home.lastGame),
    timeZone: awayZone(home.now, home.timeZone) ? mine : home.timeZone,
  };
  return { data, rinks };
}

/** Home as the person has left it: what the server said, and what they have said since. */
export function useHomeState(data: Read<PlayerHome>, me?: PlayerMe): Home {
  const { ops } = useContext(AnswersContext);
  const [, setKept] = useKept();
  const { read, now } = useJobsRead(data, ops);
  const tripOf = useTripOf();
  const keep = useCallback(
    (id: string, job: SubJob | OfferJob | null) =>
      setKept((before) => {
        const { [id]: _, ...others } = before;
        return job ? { ...others, [id]: job } : others;
      }),
    [setKept],
  );
  const { data: here, rinks } = useMemo(() => atMyClock(read), [read]);
  const ahead = useMemo(() => comingUp(here, now), [here, now]);
  const homeZone = read.timeZone;
  return useMemo(
    () => ({ data: here, rinks, homeZone, me, now, ahead, tripOf, keep }),
    [here, rinks, homeZone, me, now, ahead, tripOf, keep],
  );
}

export function useJobs(last?: StrideJob, held?: OfferJob): StrideJob[] {
  const { data, now } = useHome();
  const [kept] = useKept();
  return useMemo(
    () => [
      ...strideJobs(data, withHeld(kept, held, now), now),
      ...(last ? [last] : []),
    ],
    [data, kept, held, now, last],
  );
}

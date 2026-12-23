import { useCallback, useContext, useMemo } from "react";

import { useSessionClock } from "../../../session-clock";
import { useRemembered } from "../../../shell/memory";
import { useWorkspace } from "../../../workspace";
import { AnswersContext, withSaid } from "../answers";
import type { PlayerHome, PlayerMe, Read } from "../api";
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
  const read = useMemo(() => data && withSaid(data, ops), [data, ops]);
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
  const ahead = useMemo(() => comingUp(read, now), [read, now]);
  return useMemo(
    () => ({ data: read, me, now, ahead, tripOf, keep }),
    [read, me, now, ahead, tripOf, keep],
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

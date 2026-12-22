import { useCallback, useContext, useMemo } from "react";

import { useSessionClock } from "../../../session-clock";
import { useRemembered } from "../../../shell/memory";
import { useWorkspace } from "../../../workspace";
import { AnswersContext, withWaiting } from "../answers";
import type {
  IceSession,
  PlayerGameRow,
  PlayerHome,
  PlayerMe,
  Read,
} from "../api";
import {
  comingUp,
  deadlines,
  type Kept,
  type OfferJob,
  type StrideJob,
  type SubJob,
  strideJobs,
} from "../jobs";
import { useTripOf } from "../trip";
import type { Home } from "./context";
import { useHome } from "./context";

const NONE: Kept = {};
export const useKept = () => {
  const { guild } = useWorkspace();
  return useRemembered<Kept>(`stride.kept.${guild}`, NONE);
};

/** Home as the person has left it: what the server said, and what they have said since. */
export function useHomeState(data: Read<PlayerHome>, me?: PlayerMe): Home {
  const { ops } = useContext(AnswersContext);
  const [, setKept] = useKept();
  const read = useMemo(() => {
    const said = (row: PlayerGameRow) => withWaiting(row, ops).row;
    return ops.length
      ? {
          ...data,
          hero: data.hero && { ...data.hero, game: said(data.hero.game) },
          stream: data.stream.map((item) => {
            if (!("game" in item)) return item;
            const game = said(item.game);
            // Once it is answered it asks for nothing, though the answer still waits.
            return game.mine && !game.reconfirm
              ? {
                  kind: "game" as const,
                  actBy: null,
                  startsAt: game.startsAt,
                  game,
                }
              : { ...item, game };
          }),
        }
      : data;
  }, [data, ops]);
  const now = Math.floor(
    useSessionClock(
      deadlines(read).map((startsAt) => ({ startsAt })),
      data.timeZone,
      data.serverClock,
      30,
    ),
  );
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

export function useJobs(last?: StrideJob): StrideJob[] {
  const { data, now } = useHome();
  const [kept] = useKept();
  return useMemo(
    () => [...strideJobs(data, kept, now), ...(last ? [last] : [])],
    [data, kept, now, last],
  );
}

import { useCallback, useContext, useMemo } from "react";
import { gameKey, type Plan } from "../../../../src/mobile/model";
import { useSessionClock } from "../../../session-clock";
import { useRemembered } from "../../../shell/memory";
import { useWorkspace } from "../../../workspace";
import { usePhone } from "../../device/phone-state";
import { calendarPlan } from "../../device/plans";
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
import type { Home, Trip } from "./context";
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

/** When to leave, arrive and be home, where the phone's trip plan has them. */
function tripFrom(plan?: Plan | null): Trip | undefined {
  if (!plan?.leave || !plan.arrive) return;
  const at = (ms: number) => Math.round(ms / 1000);
  return {
    leave: at(plan.leave),
    arrive: at(plan.arrive),
    dress: plan.dress && at(plan.dress),
    back: plan.back && at(plan.back),
  };
}

/** The same for public ice. */
export function useIceTrip(session: IceSession): Trip | undefined {
  const phone = usePhone();
  const { guild } = useWorkspace();
  return tripFrom(phone ? calendarPlan(phone, guild, { session }) : null);
}

/** The same for a game. */
export function useTripOf() {
  const phone = usePhone();
  const { guild } = useWorkspace();
  return useCallback(
    (game: PlayerGameRow): Trip | undefined => {
      const plan =
        phone &&
        calendarPlan(phone, guild, {
          gameId: game.id,
          startsAt: game.startsAt,
          endsAt: game.endsAt,
        });
      return plan && plan.id === gameKey(game.id) ? tripFrom(plan) : undefined;
    },
    [phone, guild],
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

import { useCallback } from "react";
import { gameKey, type Plan } from "../../../src/mobile/model";
import { useWorkspace } from "../../workspace";
import { usePhone } from "../device/phone-state";
import { calendarPlan } from "../device/plans";
import type { IceSession, PlayerGameRow } from "./api";

/** When to leave and be home, in epoch seconds. Only the phone app plans trips. */
export type Trip = {
  leave: number;
  arrive: number;
  dress?: number;
  back?: number;
};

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

/** How long I said I am late, in minutes; nothing once I am no longer in. */
export const lateBy = ({ mine }: Pick<PlayerGameRow, "mine">) =>
  mine?.status === "in" ? (mine.runningLate?.minutes ?? 0) : 0;

/** Leaving late moves what follows it. The game ends when it did, so home stays. */
export function delayed(trip: Trip, minutes: number): Trip {
  const by = minutes * 60;
  return {
    ...trip,
    leave: trip.leave + by,
    arrive: trip.arrive + by,
    dress: trip.dress && trip.dress + by,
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
  const { guild } = useWorkspace();
  const phone = usePhone();
  return useCallback(
    (game: PlayerGameRow): Trip | undefined => {
      const plan =
        phone &&
        calendarPlan(phone, guild, {
          gameId: game.id,
          startsAt: game.startsAt,
          endsAt: game.endsAt,
        });
      if (!plan || plan.id !== gameKey(game.id)) return;
      const trip = tripFrom(plan);
      return trip && delayed(trip, lateBy(game));
    },
    [phone, guild],
  );
}

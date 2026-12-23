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
      return plan && plan.id === gameKey(game.id) ? tripFrom(plan) : undefined;
    },
    [phone, guild],
  );
}

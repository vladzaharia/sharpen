import { useCallback } from "react";
import { gameKey } from "../../../src/mobile/model";
import { useWorkspace } from "../../workspace";
import { usePhone } from "../device/phone-state";
import { calendarPlan } from "../device/plans";
import type { PlayerGameRow } from "./api";

/** When to leave and be home, in epoch seconds. Only the phone app plans trips. */
export type Trip = {
  leave: number;
  arrive: number;
  dress?: number;
  back?: number;
};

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
      if (!plan?.leave || !plan.arrive || plan.id !== gameKey(game.id)) return;
      const at = (ms: number) => Math.round(ms / 1000);
      return {
        leave: at(plan.leave),
        arrive: at(plan.arrive),
        dress: plan.dress && at(plan.dress),
        back: plan.back && at(plan.back),
      };
    },
    [phone, guild],
  );
}

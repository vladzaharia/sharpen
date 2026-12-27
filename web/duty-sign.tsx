import {
  Beer,
  ClipboardList,
  Cookie,
  GlassWater,
  type LucideIcon,
  WashingMachine,
} from "lucide-react";
import { DUTY_NAMES } from "../src/copy";
import { Outline } from "./outline";

const DUTY_SIGNS: Record<string, LucideIcon> = {
  beer: Beer,
  water: GlassWater,
  snacks: Cookie,
  laundry: WashingMachine,
};
/** One sign for one duty, in every app. */
export const dutySign = (duty: string) => {
  if (duty === "pucks") return <Outline shape="puck" weight={2} />;
  if (duty === "scorekeeper") return <Outline shape="scoreboard" weight={2} />;
  const Sign = DUTY_SIGNS[duty] ?? ClipboardList;
  return <Sign aria-hidden />;
};
/** The same sign, for a duty that comes by its name. */
export const namedDutySign = (name: string) =>
  dutySign(
    Object.entries(DUTY_NAMES).find(
      ([, named]) => named.toLowerCase() === name.toLowerCase(),
    )?.[0] ?? name,
  );

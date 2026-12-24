import {
  Beer,
  ClipboardList,
  Cookie,
  GlassWater,
  type LucideIcon,
  WashingMachine,
} from "lucide-react";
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

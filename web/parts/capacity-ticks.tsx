import { CapacityTicks } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Twelve: () => <CapacityTicks label="Skaters" filled={11} capacity={12} />,
  Empty: () => <CapacityTicks label="Skaters" filled={0} capacity={15} />,
  Many: () => <CapacityTicks label="Spots" filled={63} capacity={100} />,
};

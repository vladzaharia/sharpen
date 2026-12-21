import type { RinkGuideId } from "../../../src/core/rink-guides";
import type { Survey } from "./model";
import { angel } from "./sites/angel";
import { everett } from "./sites/everett";
import { iceplex } from "./sites/iceplex";
import { kentValley } from "./sites/kent-valley";
import { kirkland } from "./sites/kirkland";
import { lynnwood } from "./sites/lynnwood";
import { olympicview } from "./sites/olympicview";
import { renton } from "./sites/renton";
import { showare } from "./sites/showare";
import { snoqualmie } from "./sites/snoqualmie";
export const surveys: Record<RinkGuideId, Survey> = {
  iceplex,
  kirkland,
  renton,
  snoqualmie,
  olympicview,
  lynnwood,
  everett,
  "kent-valley": kentValley,
  showare,
  angel,
};

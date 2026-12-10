import type { Module } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { routeStickPuck, spBroken, spOwns } from "./discord";
import { SP_KIND, spWeek } from "./posts";
import { STICK_PUCK_MIGRATIONS } from "./schema";
import { stickPuckTick, stickPuckWake } from "./tick";

/** Stick and Puck. On by default; a missing area or channel only means nothing is posted. */
export const stickPuckModule: Module = {
  id: "stick-puck",
  migrations: STICK_PUCK_MIGRATIONS,
  enabled: (core) =>
    moduleOn(modulesOf(core.storage), "stick-puck") && !spBroken(core),
  owns: spOwns,
  route: routeStickPuck,
  posts: { [SP_KIND]: spWeek },
  wake: stickPuckWake,
  tick: stickPuckTick,
};

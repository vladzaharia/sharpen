import type { Module } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { routeStickPuck, spBroken, spOwns } from "./discord";
import { DI_KIND, diWeek, SP_KIND, spWeek } from "./posts";
import { STICK_PUCK_MIGRATIONS } from "./schema";
import { stickPuckTick, stickPuckWake } from "./tick";

/** Ice times: Stick and Puck and Drop in. On by default; a missing area or channel only means nothing is posted. */
export const stickPuckModule: Module = {
  id: "stick-puck",
  migrations: STICK_PUCK_MIGRATIONS,
  enabled: (core) =>
    moduleOn(modulesOf(core.storage), "stick-puck") && !spBroken(core),
  owns: spOwns,
  route: routeStickPuck,
  posts: { [SP_KIND]: spWeek, [DI_KIND]: diWeek },
  wake: stickPuckWake,
  tick: stickPuckTick,
};

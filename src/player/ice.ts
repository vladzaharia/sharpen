import { scheduleRange } from "../core/calendar-range";
import { moduleOn, modulesOf } from "../core/module-registry";
import { iceTimes } from "../stick-puck/ice-times";
import { PACKS } from "../stick-puck/packs";
import { SESSION_KINDS } from "../stick-puck/types";
import type { PlayerCtx } from "./games";
import { defaultAs, iceSession } from "./schedule";
import type { PlayerIce } from "./views";

/** Only the club's followed rinks, configured sources and the caller's
 * own intentions. No privileges or team membership enter this projection. */
export function iceView(
  ctx: PlayerCtx,
  params: { from?: string; to?: string },
): PlayerIce {
  const { from, to, start, end } = scheduleRange(ctx, params);
  const base = { from, to, now: ctx.now, timeZone: ctx.zone };
  const empty = (status: PlayerIce["status"]): PlayerIce => ({
    ...base,
    status,
    types: [],
    sessions: [],
    arenas: [],
    regions: [],
    areaName: null,
    iceTimeZone: null,
  });
  if (!moduleOn(modulesOf(ctx.core.storage), "stick-puck")) return empty("off");
  if (ctx.iceOn === false) return empty("unavailable");
  const ice = iceTimes(
    ctx.core,
    { start, end, userId: ctx.actorId },
    ctx.now * 1000,
  );
  const arenas = ice.arenas
    .filter((arena) => arena.listings.length)
    .map(({ rinkId, name, region, listings }) => ({
      rinkId,
      name,
      region,
      listings,
    }));
  if (!ice.area || !arenas.length) return empty("unconfigured");
  const present = new Set(arenas.map((arena) => arena.region));
  const types = SESSION_KINDS.filter((kind) =>
    arenas.some((arena) =>
      arena.listings.some((source) => source.kind === kind),
    ),
  );
  const as = defaultAs(ctx);
  return {
    ...base,
    status: "available",
    types,
    areaName: PACKS[ice.area].name,
    iceTimeZone: ice.timeZone,
    arenas,
    regions: ice.regions.filter(({ id }) => present.has(id)),
    sessions: ice.arenas.flatMap((arena) =>
      arena.sessions.map((session) => iceSession(arena, session, as, ice.area)),
    ),
  };
}

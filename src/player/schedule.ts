import { Temporal } from "@js-temporal/polyfill";
import { ICE_DATE_RANGE, KIND_NAMES } from "../copy";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import {
  type IceTimes,
  type IceTimesSession,
  iceTimes,
} from "../stick-puck/ice-times";
import { groupWords, PACKS } from "../stick-puck/packs";
import { dropInSpotsLabel, spotsLabel } from "../stick-puck/render";
import { eventsFor } from "../team/game-extras";
import { playerKind } from "../team/positions";
import {
  gameDayFlag,
  gameRows,
  gamesOf,
  type PlayerCtx,
  playerTeams,
} from "./games";
import { sharpeningView } from "./sharpening";
import type { IceSession, PlayerSchedule, ScheduleItem } from "./views";

/** Ice times, or the off answer when the module is off or its storage is unavailable: a failing module never takes a Player screen down. */
export function iceOrOff(
  core: Core,
  query: Parameters<typeof iceTimes>[1],
  nowMs: number,
): IceTimes {
  try {
    return iceTimes(core, query, nowMs);
  } catch (error) {
    if (error instanceof InputError) throw error;
    return { area: null, timeZone: null, regions: [], arenas: [] };
  }
}

const TYPES = ["game", "stick-puck", "drop-in", "event", "sharpening"] as const;
type ItemType = (typeof TYPES)[number];

/** An ice time session as the app shows it: the words come from the Discord post's own functions. */
export function iceSession(
  arena: Pick<IceTimes["arenas"][number], "rinkId" | "name">,
  s: IceTimesSession,
  defaultAs: "skater" | "goalie",
  area: IceTimes["area"],
): IceSession {
  const kindName = KIND_NAMES[s.kind];
  const left = {
    spots: s.spots ?? undefined,
    goalies: s.goalies ?? undefined,
  };
  return {
    key: s.key,
    kind: s.kind,
    kindName,
    title: `${kindName} · ${arena.name}`,
    rinkId: arena.rinkId,
    rinkName: arena.name,
    monday: s.monday,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    surface: s.surface,
    name: s.name,
    group:
      area && s.group
        ? (groupWords(PACKS[area], s.kind, s.group) ?? null)
        : null,
    spots: s.kind === "drop-in" ? dropInSpotsLabel(left) : spotsLabel(left),
    goingCount: s.going.length,
    goingSkaters: s.going.length - s.goingGoalies.length,
    goingGoalies: s.goingGoalies.length,
    mine: s.mine,
    as: s.as,
    state: s.state,
    canGo: s.state !== "started",
    goingAs:
      s.kind === "drop-in" && s.state !== "started" ? ["skater", "goalie"] : [],
    defaultAs,
  };
}

const dateOf = (epoch: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(epoch * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate();

const instantOf = (date: Temporal.PlainDate, zone: string) =>
  Math.floor(date.toZonedDateTime(zone).epochMilliseconds / 1000);

const plain = (value: string) => {
  try {
    return Temporal.PlainDate.from(value, { overflow: "reject" });
  } catch {
    throw new InputError(ICE_DATE_RANGE);
  }
};
const list = (value: string | undefined) =>
  value ? value.split(",").filter(Boolean) : undefined;

/** The role a Drop in Going preselects: goalie for a goalie, else skater. */
export const defaultAs = (ctx: PlayerCtx): "skater" | "goalie" =>
  ctx.teamOn !== false &&
  ctx.personId &&
  playerKind(ctx.sql, ctx.personId, null) === "goalie"
    ? "goalie"
    : "skater";

/** A bounded run of club dates, including short and long civil days. */
export function scheduleRange(
  ctx: Pick<PlayerCtx, "now" | "zone">,
  params: { from?: string; to?: string },
) {
  for (const day of [params.from, params.to])
    if (day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(day))
      throw new InputError(ICE_DATE_RANGE);
  const today = dateOf(ctx.now, ctx.zone);
  const from = params.from ? plain(params.from) : today;
  const to = params.to ? plain(params.to) : from.add({ days: 13 });
  if (
    Temporal.PlainDate.compare(from, to) > 0 ||
    from.until(to, { largestUnit: "days" }).days >= 8 * 7
  )
    throw new InputError(ICE_DATE_RANGE);
  return {
    from: from.toString(),
    to: to.toString(),
    start: instantOf(from, ctx.zone),
    end: instantOf(to.add({ days: 1 }), ctx.zone),
  };
}

export function scheduleView(
  ctx: PlayerCtx,
  params: { from?: string; to?: string; types?: string; arenas?: string },
): PlayerSchedule {
  const { from, to, start, end } = scheduleRange(ctx, params);
  const asked = list(params.types);
  if (asked?.some((t) => !TYPES.includes(t as ItemType)))
    throw new InputError("Choose what to show.");
  const wants = (type: ItemType) => !asked || asked.includes(type);
  const rinks = list(params.arenas);
  const teams =
    ctx.teamOn === false || (!wants("game") && !wants("event"))
      ? []
      : playerTeams(ctx);
  const teamIds = teams.map((team) => team.id);
  const items: ScheduleItem[] = [];
  if (ctx.teamOn !== false && wants("game")) {
    const rows = gamesOf(
      ctx,
      { teams, includeSubAsks: true },
      `games.starts_at < ?
        AND (games.starts_at >= ? OR (games.status = 'scheduled' AND games.ends_at > ?))
        AND games.status IN ('scheduled','postponed','cancelled','final','forfeit')
        ORDER BY games.starts_at, games.id`,
      end,
      start,
      Math.max(start, ctx.now),
    );
    for (const game of gameRows(ctx, rows))
      items.push({ type: "game", startsAt: game.startsAt, game });
  }
  if (ctx.teamOn !== false && wants("event"))
    for (const event of eventsFor(ctx.sql, teams, start, end, ctx))
      items.push({ type: "event", startsAt: event.startsAt, event });
  if (wants("sharpening") && ctx.sharpeningOn !== false)
    for (const r of sharpeningView(ctx).reservations)
      if (r.startsAt >= start && r.startsAt < end)
        items.push({
          type: "sharpening",
          startsAt: r.startsAt,
          sessionId: r.sessionId,
          description: r.description,
          slot: r.slot,
          hollow: r.hollow,
        });
  const kinds = (["stick-puck", "drop-in"] as const).filter(wants);
  let arenas: PlayerSchedule["arenas"] = [];
  let regions: PlayerSchedule["regions"] = [];
  let iceTimeZone: string | null = null;
  if (kinds.length && ctx.iceOn !== false) {
    const ice = iceOrOff(
      ctx.core,
      {
        start,
        end,
        kinds: [...kinds],
        userId: ctx.actorId,
      },
      ctx.now * 1000,
    );
    iceTimeZone = ice.timeZone;
    regions = ice.regions;
    arenas = ice.arenas.map((a) => ({
      rinkId: a.rinkId,
      name: a.name,
      ...(a.region ? { region: a.region } : {}),
      count: a.sessions.length,
      knownThrough: a.knownThrough,
      urls: a.urls,
    }));
    let as: ReturnType<typeof defaultAs> | undefined;
    for (const arena of ice.arenas) {
      if (!arena.sessions.length || (rinks && !rinks.includes(arena.rinkId)))
        continue;
      as ??= defaultAs(ctx);
      for (const s of arena.sessions)
        items.push({
          type: "ice",
          startsAt: s.startsAt,
          session: iceSession(arena, s, as, ice.area),
        });
    }
  }
  items.sort((a, b) => a.startsAt - b.startsAt);
  return {
    ...gameDayFlag(ctx, teamIds),
    teams,
    from,
    to,
    items,
    arenas,
    regions,
    iceTimeZone,
    timeZone: ctx.zone,
    now: ctx.now,
  };
}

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
import { eventAnswerCounts, eventAnswerOf } from "../team/event-answers";
import { teamEvents } from "../team/events";
import { playerKind } from "../team/positions";
import { gameDayFlag, gameRow, gamesOf, type PlayerCtx } from "./games";
import { sharpeningView } from "./sharpening";
import type {
  IceSession,
  PlayerSchedule,
  ScheduleItem,
  TeamEvent,
} from "./views";

type Sql = SqlStorage;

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

/** The viewer's teams' events in [from, to), cancelled ones flagged, from the one reader Game Day shares, with the viewer's answer. */
export function eventsFor(
  sql: Sql,
  teamIds: string[],
  from: number,
  to: number,
  viewer: { personId: string | undefined; now: number },
): TeamEvent[] {
  return teamEvents(sql, teamIds, from, to).map((e) => ({
    id: e.id,
    teamId: e.teamId,
    title: e.title,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    place: e.place,
    note: e.note,
    cancelled: e.cancelled,
    myAnswer:
      (viewer.personId && eventAnswerOf(sql, e.id, viewer.personId)?.status) ||
      null,
    canAnswer:
      viewer.personId !== undefined && !e.cancelled && viewer.now < e.endsAt,
    counts: eventAnswerCounts(sql, e.id),
  }));
}

const TYPES = ["game", "stick-puck", "drop-in", "event", "sharpening"] as const;
type ItemType = (typeof TYPES)[number];

/** An ice time session as the app shows it: the words come from the Discord post's own functions. */
export function iceSession(
  arena: Pick<IceTimes["arenas"][number], "rinkId" | "name">,
  s: IceTimesSession,
  defaultAs: "skater" | "goalie",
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
    group: s.group
      ? (Object.values(PACKS)
          .map((pack) => groupWords(pack, s.kind, s.group as string))
          .find(Boolean) ?? null)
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
  Math.floor(
    date.toZonedDateTime({ timeZone: zone, plainTime: "00:00" })
      .epochMilliseconds / 1000,
  );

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
  ctx.personId && playerKind(ctx.sql, ctx.personId, null) === "goalie"
    ? "goalie"
    : "skater";

export function scheduleView(
  ctx: PlayerCtx,
  params: { from?: string; to?: string; types?: string; arenas?: string },
): PlayerSchedule {
  const today = dateOf(ctx.now, ctx.zone);
  const from = params.from ? plain(params.from) : today;
  const to = params.to ? plain(params.to) : from.add({ days: 13 });
  if (
    Temporal.PlainDate.compare(from, to) > 0 ||
    from.until(to, { largestUnit: "days" }).days >= 8 * 7
  )
    throw new InputError(ICE_DATE_RANGE);
  const asked = list(params.types);
  if (asked?.some((t) => !TYPES.includes(t as ItemType)))
    throw new InputError("Choose what to show.");
  const wants = (type: ItemType) => !asked || asked.includes(type);
  const rinks = list(params.arenas);
  const start = instantOf(from, ctx.zone);
  const end = instantOf(to.add({ days: 1 }), ctx.zone);
  const items: ScheduleItem[] = [];
  if (wants("game"))
    for (const row of gamesOf(
      ctx,
      "games.starts_at >= ? AND games.starts_at < ? AND games.status IN ('scheduled','postponed','cancelled','final','forfeit') ORDER BY games.starts_at, games.id",
      start,
      end,
    ).filter((g) => ctx.rank(g.team_id) !== null))
      items.push({
        type: "game",
        startsAt: row.starts_at,
        game: gameRow(ctx, row),
      });
  if (wants("event"))
    for (const event of eventsFor(ctx.sql, myTeamIds(ctx), start, end, {
      personId: ctx.personId,
      now: ctx.now,
    }))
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
  if (kinds.length) {
    const ice = iceOrOff(
      ctx.core,
      {
        from: from.toString(),
        to: to.toString(),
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
    for (const arena of ice.arenas)
      if (!rinks || rinks.includes(arena.rinkId))
        for (const s of arena.sessions)
          items.push({
            type: "ice",
            startsAt: s.startsAt,
            session: iceSession(arena, s, defaultAs(ctx)),
          });
  }
  items.sort((a, b) => a.startsAt - b.startsAt);
  return {
    ...gameDayFlag(ctx, myTeamIds(ctx)),
    from: from.toString(),
    to: to.toString(),
    items,
    arenas,
    regions,
    iceTimeZone,
    timeZone: ctx.zone,
    now: ctx.now,
  };
}

function myTeamIds(ctx: PlayerCtx): string[] {
  return ctx.sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .map((t) => t.id)
    .filter((id) => ctx.rank(id) !== null);
}

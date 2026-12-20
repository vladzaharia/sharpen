import { playerPaths } from "../core/player-paths";
import { localDate } from "../local-time";
import {
  type Agenda,
  type Commitment,
  type DeviceApp,
  deviceKey,
  gameKey,
  PLAN_LIMIT,
  type Plan,
  type PlanKind,
  type Snapshot,
  TEAM_WRAP_MS,
} from "./model";

export const minutes = 60_000;
export const personalKinds = [
  "game",
  "practice",
  "event",
  "ice",
  "sharpening",
] as const;
export type PersonalKind = (typeof personalKinds)[number];
const teamKinds = personalKinds.filter(
  (k) => k !== "ice" && k !== "sharpening",
);
export function calendarKinds(app: DeviceApp): readonly PersonalKind[] {
  return app === "gameday" ? teamKinds : personalKinds;
}
export type Trip = {
  drive: number;
  parking: number;
  skater: number;
  goalie: number;
  before: number;
  returning: number;
  pack: number;
  breakfast: number;
};
export type Estimate = { id: string; minutes: number; at?: number };
export const driveKey = (
  plan: Pick<Plan, "id" | "start" | "place" | "arrive">,
) => deviceKey(plan.id, plan.start, plan.place, plan.arrive);
export type Preferences = {
  drives?: Estimate[];
  trip: Trip;
  teamIds: string[] | null;
  kinds: PersonalKind[];
  confirmedOnly: boolean;
  protect: boolean;
  check: boolean;
};
export const limits: Trip = {
  drive: 360,
  parking: 120,
  skater: 180,
  goalie: 180,
  before: 180,
  returning: 360,
  pack: 180,
  breakfast: 360,
};
export function defaults(app: DeviceApp): Preferences {
  return {
    trip: {
      drive: 25,
      parking: 5,
      skater: 20,
      goalie: 35,
      before: 10,
      returning: 25,
      pack: 15,
      breakfast: 30,
    },
    teamIds: null,
    kinds: [...calendarKinds(app)],
    confirmedOnly: app === "player",
    protect: false,
    check: false,
  };
}
export function preferenceKey(app: DeviceApp, scope: string) {
  return `hockey-plan.1.${app}.${scope}`;
}
export function readPreferences(
  raw: string | null,
  app: DeviceApp,
): Preferences {
  const value = defaults(app);
  if (!raw) return value;
  let input: Partial<Preferences>;
  try {
    input = JSON.parse(raw);
  } catch {
    return value;
  }
  if (!input || typeof input !== "object") return value;
  if (Array.isArray(input.drives)) {
    value.drives = input.drives.slice(0, 16).flatMap((item) => {
      if (
        !item ||
        typeof item.id !== "string" ||
        !/^[a-f0-9]{32}$/.test(item.id) ||
        !Number.isInteger(item.minutes) ||
        item.minutes < 1 ||
        item.minutes > limits.drive
      )
        return [];
      return [
        {
          id: item.id,
          minutes: item.minutes,
          ...(Number.isSafeInteger(item.at) && { at: item.at }),
        },
      ];
    });
  }
  for (const name of Object.keys(limits) as (keyof Trip)[]) {
    const n = input.trip?.[name];
    if (
      typeof n === "number" &&
      Number.isInteger(n) &&
      n >= 0 &&
      n <= limits[name]
    )
      value.trip[name] = n;
  }
  if (
    Array.isArray(input.teamIds) &&
    input.teamIds.every((id) => typeof id === "string")
  )
    value.teamIds = input.teamIds;
  if (Array.isArray(input.kinds))
    value.kinds = personalKinds.filter((k) => input.kinds?.includes(k));
  if (typeof input.confirmedOnly === "boolean")
    value.confirmedOnly = input.confirmedOnly;
  value.protect = app === "player" && input.protect === true;
  value.check = app === "player" && input.check === true;
  return value;
}

const calendar = (app: DeviceApp) =>
  app === "player" ? playerPaths.schedule : "/apps/gameday/team/calendar";

function destination(data: Agenda, entry: Commitment) {
  const { app, guild, zone } = data;
  const { gameId, teamId, plan } = entry;
  const query = new URLSearchParams({ guild });
  if (app === "gameday" && teamId) query.set("team", teamId);
  let path: string = calendar(app);
  if (gameId && (plan.kind === "game" || plan.kind === "practice"))
    path =
      app === "player"
        ? playerPaths.game.replace("$gameId", encodeURIComponent(gameId))
        : `/apps/gameday/${encodeURIComponent(gameId)}`;
  else if (plan.kind === "sharpening" && app === "player")
    path = playerPaths.sharpening;
  else query.set("day", localDate(plan.start / 1000, zone));
  return `${path}?${query}`;
}

/** Work back from the moment the team wants everyone dressed. A reservation is an
 * arrival deadline. Never subtract changing twice or move the actual puck drop. */
export function tripTimes(entry: Commitment, prefs: Trip, dropOff?: number) {
  const { start, end, kind } = entry.plan;
  const change =
    kind === "event" || kind === "sharpening"
      ? 0
      : prefs[entry.role ?? "skater"];
  const before =
    kind === "game" || kind === "practice"
      ? (entry.dressMinutes ?? prefs.before)
      : 0;
  const dress = start - before * minutes;
  const arrive = Math.min(dress - change * minutes, dropOff ?? Infinity);
  const leave = arrive - (prefs.parking + prefs.drive) * minutes;
  const headHome = end + (change + prefs.parking) * minutes;
  return {
    dress,
    arrive,
    leave,
    pack: leave - prefs.pack * minutes,
    ...((kind === "game" || kind === "practice") &&
      prefs.returning > 0 && {
        headHome,
      }),
    back: headHome + prefs.returning * minutes,
  };
}

type Interval = { start: number; end: number };
export type CheckRange = Interval & { id: string; related?: string[] };
export const overlaps = (a: Interval, b: Interval) =>
  a.start < b.end && b.start < a.end;

export function checkRange(plan: Plan, entries: Commitment[]): CheckRange {
  const key = entries.find((entry) => entry.plan.id === plan.id)?.gameId;
  const related = key
    ? entries
        .filter(
          (entry) =>
            entry.gameId === key &&
            entry.plan.id !== plan.id &&
            entry.plan.confirmed,
        )
        .map((e) => e.plan.id)
    : [];
  return {
    id: plan.id,
    start: plan.leave ?? plan.start,
    end: plan.back ?? plan.end,
    ...(related.length && { related: related.slice(0, 16) }),
  };
}

export function clashes(range: CheckRange, plans: Plan[]) {
  return plans.some(
    (p) =>
      p.id !== range.id &&
      p.kind !== "busy" &&
      !p.cancelled &&
      p.confirmed &&
      !range.related?.includes(p.id) &&
      overlaps(range, { start: p.leave ?? p.start, end: p.back ?? p.end }),
  );
}

/** Union all personal buffers, then subtract actual commitments. Two nearby
 * games share the intervening block. Independent gatherings keep their own UID. */
function travel(plans: Plan[], agenda: Agenda) {
  type Span = Interval & { id: string };
  const accepted = plans.filter(
    (p) => p.confirmed && !p.cancelled && p.include,
  );
  const buffers: Span[] = [];
  for (const plan of accepted) {
    if (plan.leave !== undefined && plan.leave < plan.start)
      buffers.push({ id: `to-${plan.id}`, start: plan.leave, end: plan.start });
    if (plan.back !== undefined && plan.back > plan.end)
      buffers.push({ id: `home-${plan.id}`, start: plan.end, end: plan.back });
  }
  const merged: Span[] = [];
  for (const block of buffers.sort(
    (a, b) => a.start - b.start || a.id.localeCompare(b.id),
  )) {
    const last = merged.at(-1);
    if (last && last.end >= block.start)
      last.end = Math.max(last.end, block.end);
    else merged.push({ ...block });
  }
  const result: Plan[] = [];
  for (const block of merged) {
    const add = (id: string, start: number, end: number) => {
      if (end <= start) return;
      result.push({
        id,
        kind: "busy",
        title: "Busy",
        place: "",
        start,
        end,
        zone: agenda.zone,
        path: `${calendar(agenda.app)}?guild=${agenda.guild}`,
        confirmed: true,
        include: true,
        cancelled: false,
      });
    };
    let { start, id } = block;
    for (const plan of accepted) {
      if (plan.end <= start || plan.start >= block.end) continue;
      add(id, start, plan.start);
      start = plan.end;
      id = `after-${plan.id}`;
    }
    add(id, start, block.end);
  }
  return result;
}

// Only the trip allowances and calendar filters are needed by the optional
// background read. Device calendar choices and wake-up settings stay local.
export function refreshOptions(
  settings: Preferences,
  app: DeviceApp = "player",
) {
  const {
    trip: { breakfast: _, ...trip },
    teamIds,
    kinds,
    confirmedOnly,
    protect,
  } = settings;
  if (app === "gameday")
    return JSON.stringify({
      teamIds,
      kinds: teamKinds.filter((k) => kinds.includes(k)),
    });
  return JSON.stringify({
    trip,
    teamIds,
    kinds,
    confirmedOnly,
    protect,
    ...(settings.drives?.length && {
      drives: settings.drives.map(({ id, minutes }) => ({ id, minutes })),
    }),
  });
}
export function planned(data: Agenda, settings: Preferences): Snapshot {
  const { guild, scope, at, expires, from, to, entries } = data;
  const missing = new Set<PlanKind>(data.incomplete);
  const plans: Plan[] = [];
  const dropOff = new Map<string, number>();
  for (const { plan, gameId } of entries) {
    if (
      gameId &&
      plan.kind === "sharpening" &&
      plan.confirmed &&
      !plan.cancelled
    )
      dropOff.set(
        gameId,
        Math.min(dropOff.get(gameId) ?? Infinity, plan.start),
      );
  }
  for (const entry of entries) {
    const { plan, teamId, gameId } = entry;
    if (plan.kind === "busy" || (entry.declined && !plan.cancelled)) continue;
    const isGame = plan.kind === "game" || plan.kind === "practice";
    // A Rally snapshot can outlive a game screen. Only publish a game and
    // its bench/roll data under the current member's authorized team.
    if (
      isGame &&
      data.app === "gameday" &&
      (!gameId ||
        plan.id !== gameKey(gameId) ||
        !teamId ||
        !data.teams.some((team) => team.id === teamId))
    )
      continue;
    if (plan.captain && (!isGame || data.app !== "gameday")) continue;
    if (plan.teamTask && !plan.captain) continue;
    if (
      plan.start < from - 86400000 ||
      plan.end > to + 3 * 86400000 ||
      plan.start >= plan.end ||
      plan.end - plan.start > 7 * 86400000
    ) {
      missing.add(plan.kind);
      missing.add("busy");
      continue;
    }
    const include =
      !entry.returnOnly &&
      !plan.cancelled &&
      settings.kinds.includes(plan.kind) &&
      (!settings.confirmedOnly || plan.confirmed) &&
      (!teamId ||
        settings.teamIds === null ||
        settings.teamIds.includes(teamId));
    const path = destination(data, entry);
    if (data.app === "gameday") {
      // A previously cached agenda may also carry public ice, personal bookings
      // and trip details. Rebuild the team plan without any player fields.
      if (plan.kind === "sharpening" || plan.kind === "ice") continue;
      if (
        entry.returnOnly &&
        (!plan.captain ||
          plan.teamTask === "complete" ||
          at >= plan.end + TEAM_WRAP_MS)
      )
        continue;
      const {
        arrive: _arrive,
        leave: _leave,
        back: _back,
        pack: _pack,
        headHome: _headHome,
        dress: _dress,
        duties: _duties,
        dutyIds: _ids,
        reply: _reply,
        spot: _spot,
        ...team
      } = plan;
      plans.push({
        ...team,
        ...(teamId && { teamId: deviceKey(data.guild, teamId) }),
        path,
        include,
        ...(isGame &&
          !plan.cancelled &&
          entry.dressMinutes !== undefined && {
            dress: plan.start - entry.dressMinutes * minutes,
          }),
      });
      continue;
    }
    const earlier = isGame && gameId ? dropOff.get(gameId) : undefined;
    const linked =
      earlier !== undefined &&
      earlier > plan.start - 12 * 60 * minutes &&
      earlier < plan.start
        ? earlier
        : undefined;
    let times = tripTimes(entry, settings.trip, linked);
    if (entry.returnOnly && times.back <= at) continue;
    if (settings.drives?.length) {
      const id = driveKey({ ...plan, arrive: times.arrive });
      const estimate = settings.drives.find((item) => item.id === id);
      if (estimate)
        times = tripTimes(
          entry,
          { ...settings.trip, drive: estimate.minutes },
          linked,
        );
    }
    const trip =
      plan.cancelled || (!isGame && plan.kind !== "ice") ? undefined : times;
    // With all allowances at zero, there is no advance alarm.
    plans.push({
      ...plan,
      ...(teamId && { teamId: deviceKey(data.guild, teamId) }),
      path,
      include,
      ...trip,
      ...(trip && trip.leave >= plan.start && { leave: undefined }),
    });
  }
  plans.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  if (data.app === "player" && settings.protect)
    plans.push(...travel(plans, data));
  if (plans.length > PLAN_LIMIT)
    for (const plan of plans.splice(PLAN_LIMIT)) missing.add(plan.kind);
  // Calendar filters do not hide a workout. Access still requires the
  // current app's team list and the same guild-specific team key.
  const training = data.training
    ?.filter(
      (row) =>
        data.teams.some((team) => team.id === row.id) &&
        row.teamId === deviceKey(guild, row.id),
    )
    .map((row) => {
      // A cached Rally agenda from an older server can still contain a workout.
      if (data.app !== "gameday" || !row.away) return row;
      const { away: _, ...team } = row;
      return team;
    });
  return {
    guild,
    scope,
    at,
    expires,
    from,
    to,
    plans,
    refresh: refreshOptions(settings, data.app),
    rules: data.rules,
    ...(training?.length && { training }),
    ...(missing.size && { incomplete: [...missing] }),
    ...(data.subAvailableUntil && {
      subAvailableUntil: data.subAvailableUntil,
    }),
  };
}

export function nextPlan(snapshot: Snapshot, now: number) {
  const games = snapshot.plans.filter(
    (p) =>
      (p.kind === "game" || p.kind === "practice") &&
      p.end > now &&
      !p.final &&
      !p.cancelled,
  );
  return games.find((p) => p.confirmed) ?? games[0];
}

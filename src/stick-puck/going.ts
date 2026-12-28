import { Temporal } from "@js-temporal/polyfill";
import {
  FULL,
  GOALIES_FULL,
  GOING_EXPIRED,
  GOING_NO_SESSIONS,
  GOING_NOT_OFFERED,
  GOING_WEEK_ENDED,
  ICE_NOT_STARTED,
  ICE_STARTED,
  iceRestriction,
  midLine,
  REQUEST_OUT_OF_DATE,
  SCHEDULE_NOT_AVAILABLE,
  SKATERS_FULL,
} from "../copy";
import { clock as clockOf } from "../core/game-clock";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import {
  type ArenaWeek,
  availableRoles,
  canSayWent,
  compareSessions,
  listedSessions,
  loaded,
  pickState,
} from "./arena-week";
import { iceAudience, postedGear } from "./labels";
import { followedRinks, PACKS } from "./packs/index";
import { arenaWeekOf, goaliesFor, goingFor, syncArenaPosts } from "./posts";
import {
  dayLabel,
  dropInSpotsLabel,
  roomLabel,
  showSurface,
  spotsLabel,
} from "./render";
import { kindChannel, spSettings } from "./settings";
import { localDate, weekBounds } from "./time";
import {
  SESSION_KINDS,
  type Session,
  type SessionKind,
  sessionKey,
} from "./types";

export type SessionOption = {
  key: string;
  surface?: string;
  label: string;
  description?: string;
  roles: GoingRole[];
};

/** Discord's longest option label or description. */
const LONGEST = 100;

const clock = (epoch: number, zone: string) => clockOf(epoch, zone, "context");

const EVERY_ROLE: Record<SessionKind, GoingRole[]> = {
  "stick-puck": ["skater"],
  "drop-in": ["skater", "goalie"],
};

/** The arena's unstarted sessions this week, in time order; [] when the arena is stale or not loaded.
 *  "Mon Dec 14, 6:00 AM to 7:15 AM", with the sheet when it distinguishes a time or entrance.
 *  A drop-in adds ", Novice" and carries its spots in the description. */
export function arenaOptions(week: ArenaWeek, now: number): SessionOption[] {
  return optionsOf(week, (s) => pickState(s, now) !== "started");
}

/** The sessions that have begun and can still be marked "I went". Spots no longer matter. */
export const wentOptions = (week: ArenaWeek, now: number): SessionOption[] =>
  optionsOf(week, (s) => canSayWent(s.startsAt, week.pack.timeZone, now)).map(
    (option) => ({ ...option, roles: EVERY_ROLE[week.kind] }),
  );

function optionsOf(
  week: ArenaWeek,
  on: (session: Session) => boolean,
): SessionOption[] {
  if (!loaded(week)) return [];
  const zone = week.pack.timeZone;
  const sheets = new Map<string, Set<string>>();
  const mine = listedSessions(week);
  for (const s of mine) {
    const date = localDate(s.startsAt, zone);
    sheets.set(date, (sheets.get(date) ?? new Set()).add(s.surface ?? ""));
  }
  const seen = new Set<string>();
  const options: SessionOption[] = [];
  const ordered = mine.sort(compareSessions);
  for (const s of ordered) {
    const key = sessionKey(s);
    if (!on(s) || seen.has(key)) continue;
    seen.add(key);
    const date = localDate(s.startsAt, zone);
    const surface =
      showSurface(week.rink.id, sheets.get(date)?.size ?? 0) && s.surface
        ? `, ${s.surface}`
        : "";
    const when = `${dayLabel(date)}, ${clock(s.startsAt, zone)} to ${clock(s.endsAt, zone)}${surface}`;
    const dropIn = week.kind === "drop-in";
    const detail = dropIn ? s.name : spotsLabel(s);
    const restriction = iceRestriction(
      s.name ?? "",
      iceAudience(week.pack, s) ?? "",
    );
    const gear = postedGear(s.posting);
    const description = [
      restriction,
      roomLabel(s),
      dropIn ? dropInSpotsLabel(s) : null,
      gear,
    ]
      .filter(Boolean)
      .map((words, i) => (i && words === gear ? midLine(String(words)) : words))
      .join(", ");
    options.push({
      key,
      surface: s.surface,
      roles: availableRoles(s),
      label: `${when}${detail ? `, ${detail}` : ""}`.slice(0, LONGEST),
      ...(description && { description: description.slice(0, LONGEST) }),
    });
  }
  return options;
}

/** The keys a member may pick for one arena, kind and week: what setPicks's `offered` must be. */
export function offeredKeys(
  core: Core,
  monday: string,
  rinkId: string,
  kind: SessionKind,
  now: number,
): string[] {
  const area = spSettings(core.storage.sql).area;
  const week = area ? arenaWeekOf(core, area, monday, rinkId, now, kind) : null;
  return week ? arenaOptions(week, now).map((o) => o.key) : [];
}

export type GoingRole = "skater" | "goalie";

/** The times this member picked after `since`, epoch milliseconds. */
export const pickedSince = (
  sql: SqlStorage,
  monday: string,
  rinkId: string,
  userId: string,
  since: number,
) =>
  new Set(
    sql
      .exec<{ session_key: string }>(
        "SELECT session_key FROM sp_going WHERE pack_id = ? AND week_start = ? AND rink_id = ? AND user_id = ? AND joined_at > ?",
        spSettings(sql).area ?? "",
        monday,
        rinkId,
        userId,
        since,
      )
      .toArray()
      .map((row) => row.session_key),
  );

/** Sets the member's picks among `offered` to `picked`, keeping joined_at for kept picks. On a drop-in, `goalies` (a subset
 *  of `picked`) are the ones in goal and the rest skate; a kept pick whose role changes counts as a change. Bumps
 *  sp_arenas.going_rev and re-syncs the arena posts only on change. InputError when picked is not inside offered. Caller's transaction. */
export function setPicks(
  core: Core,
  monday: string,
  rinkId: string,
  userId: string,
  offered: string[],
  picked: string[],
  now: number,
  kind: SessionKind = "stick-puck",
  goalies?: string[],
): boolean {
  const sql = core.storage.sql;
  const pack = spSettings(sql).area;
  if (!pack) throw new InputError(GOING_EXPIRED);
  if (!picked.every((key) => offered.includes(key)))
    throw new InputError(GOING_NOT_OFFERED);
  const inGoal = goaliesFor(sql, pack, monday, rinkId);
  const mine = new Map<string, GoingRole | null>(
    [...goingFor(sql, pack, monday, rinkId)]
      .filter(([key, users]) => offered.includes(key) && users.includes(userId))
      .map(([key]) => [
        key,
        kind !== "drop-in"
          ? null
          : inGoal.get(key)?.includes(userId)
            ? "goalie"
            : "skater",
      ]),
  );
  // Without `goalies` a kept pick keeps its stored role.
  const roleOf = (key: string): GoingRole | null =>
    kind !== "drop-in"
      ? null
      : goalies
        ? goalies.includes(key)
          ? "goalie"
          : "skater"
        : (mine.get(key) ?? "skater");
  const wanted = new Set(picked);
  const added = [...wanted].filter((key) => !mine.has(key));
  const dropped = [...mine.keys()].filter((key) => !wanted.has(key));
  const changed = [...wanted].filter(
    (key) => mine.has(key) && mine.get(key) !== roleOf(key),
  );
  if (!added.length && !dropped.length && !changed.length) return false;
  for (const key of changed)
    sql.exec(
      "UPDATE sp_going SET role = ? WHERE pack_id = ? AND session_key = ? AND user_id = ?",
      roleOf(key),
      pack,
      key,
      userId,
    );
  for (const key of dropped)
    sql.exec(
      "DELETE FROM sp_going WHERE pack_id = ? AND session_key = ? AND user_id = ?",
      pack,
      key,
      userId,
    );
  for (const key of added)
    sql.exec(
      "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at, role) VALUES (?, ?, ?, ?, ?, ?, ?)",
      pack,
      monday,
      rinkId,
      key,
      userId,
      now,
      roleOf(key),
    );
  sql.exec(
    "INSERT INTO sp_arenas (pack_id, week_start, rink_id, kind, going_rev) VALUES (?, ?, ?, ?, 1) ON CONFLICT(pack_id, week_start, rink_id, kind) DO UPDATE SET going_rev = going_rev + 1",
    pack,
    monday,
    rinkId,
    kind,
  );
  syncArenaPosts(core, now);
  return true;
}

/** A complete, nonempty Discord member listing is the evidence that someone left. */
export function forgetDepartedGoing(sql: SqlStorage) {
  const gone = "user_id NOT IN (SELECT discord_id FROM member_sync_seen)";
  if (!sql.exec("SELECT 1 FROM member_sync_seen LIMIT 1").toArray().length)
    return;
  sql.exec(`UPDATE sp_arenas SET going_rev = going_rev + 1 WHERE (pack_id, week_start, rink_id) IN
    (SELECT pack_id, week_start, rink_id FROM sp_going WHERE ${gone})`);
  sql.exec(`DELETE FROM sp_going WHERE ${gone}`);
}

const isMonday = (date: string) => {
  try {
    return (
      Temporal.PlainDate.from(date, { overflow: "reject" }).dayOfWeek === 1
    );
  } catch {
    return false;
  }
};

/** What a going control may act on: the arena's week, its sessions on offer and those that have begun (`past`), or the words that refuse it
 *  (`rinkId` only when the rink is the pack's). Shared by the Discord controls and the web. */
export type GoingGate =
  | { week: ArenaWeek; options: SessionOption[]; past: SessionOption[] }
  | { refusal: string; rinkId?: string };
export function goingGate(
  core: Core,
  monday: string,
  rinkId: string,
  kind: SessionKind,
  now: number,
): GoingGate {
  const settings = spSettings(core.storage.sql);
  const pack = settings.area ? PACKS[settings.area] : undefined;
  const known = pack?.rinks.some((r) => r.id === rinkId);
  if (
    !pack ||
    !known ||
    !followedRinks(pack, settings).some((r) => r.id === rinkId) ||
    !isMonday(monday) ||
    !kindChannel(core, kind)
  )
    return { refusal: GOING_EXPIRED, rinkId: known ? rinkId : undefined };
  const { end } = weekBounds(monday, pack.timeZone);
  const over = now >= end * 1000;
  // Its last time began before the week was over.
  if (over && !canSayWent(end - 1, pack.timeZone, now))
    return { refusal: GOING_WEEK_ENDED, rinkId };
  const week = arenaWeekOf(core, pack.id, monday, rinkId, now, kind);
  if (!week || !loaded(week))
    return { refusal: SCHEDULE_NOT_AVAILABLE, rinkId };
  const options = arenaOptions(week, now);
  const past = wentOptions(week, now);
  if (!options.length && !past.length)
    return { refusal: over ? GOING_WEEK_ENDED : GOING_NO_SESSIONS, rinkId };
  return { week, options, past };
}

/** The rink may fill after someone shared a plan. Keep that exact pick
 * removable, including when Discord submits an entire day at once. */
export function pickRefusal(
  week: ArenaWeek,
  option: SessionOption,
  user: string,
  role: GoingRole,
) {
  if (option.roles.includes(role)) return;
  if (
    week.going.get(option.key)?.includes(user) &&
    (week.goalies.get(option.key)?.includes(user) ? "goalie" : "skater") ===
      role
  )
    return;
  return week.kind === "stick-puck"
    ? FULL
    : role === "goalie"
      ? GOALIES_FULL
      : SKATERS_FULL;
}

export type IcePick = {
  kind: SessionKind;
  monday: string;
  rinkId: string;
  key: string;
  going: boolean;
  as?: GoingRole; // required for a drop-in pick that is going; ignored otherwise
  went?: boolean; // said of a time that has begun: "I went", not "I'm going"
};

/** The web's I'm going and I went: marks one session picked or not for the member, through setPicks, so the arena's Discord message follows.
 *  InputError with the gate's words, when the tense is not the one of the server's clock, or the expired message when the session is
 *  not on offer (unknown, more than seven days ago, or in a group that is off). Caller's transaction, after the pause and module checks; returns the session's going list. */
export function icePick(
  core: Core,
  userId: string,
  pick: IcePick,
  now: number,
): { going: string[]; goalies: string[]; mine: boolean; as: GoingRole | null } {
  const { kind, monday, rinkId, key } = pick;
  if (!SESSION_KINDS.includes(kind) || typeof key !== "string")
    throw new InputError(GOING_EXPIRED);
  const gate = goingGate(core, monday, rinkId, kind, now);
  if ("refusal" in gate) throw new InputError(gate.refusal);
  const ahead = gate.options.find((o) => o.key === key);
  const option = ahead ?? gate.past.find((o) => o.key === key);
  if (!option) throw new InputError(GOING_EXPIRED);
  // Taking it back is the same in both tenses.
  if (pick.going && !!ahead === !!pick.went)
    throw new InputError(ahead ? ICE_NOT_STARTED : ICE_STARTED);
  if (
    kind === "drop-in" &&
    pick.going &&
    pick.as !== "skater" &&
    pick.as !== "goalie"
  )
    throw new InputError(REQUEST_OUT_OF_DATE);
  if (pick.going) {
    const refusal = pickRefusal(
      gate.week,
      option,
      userId,
      kind === "drop-in" && pick.as === "goalie" ? "goalie" : "skater",
    );
    if (refusal) throw new InputError(refusal);
  }
  setPicks(
    core,
    monday,
    rinkId,
    userId,
    [key],
    pick.going ? [key] : [],
    now,
    kind,
    kind === "drop-in" && pick.going && pick.as === "goalie" ? [key] : [],
  );
  const area = spSettings(core.storage.sql).area as NonNullable<
    ReturnType<typeof spSettings>["area"]
  >;
  const going = goingFor(core.storage.sql, area, monday, rinkId).get(key) ?? [];
  const goalies =
    goaliesFor(core.storage.sql, area, monday, rinkId).get(key) ?? [];
  const mine = going.includes(userId);
  return {
    going,
    goalies,
    mine,
    as:
      !mine || kind !== "drop-in"
        ? null
        : goalies.includes(userId)
          ? "goalie"
          : "skater",
  };
}

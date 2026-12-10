import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { syncArenaPosts } from "./posts";
import { type ArenaWeek, dayLabel, loaded } from "./render";
import { spSettings } from "./settings";
import { localDate } from "./time";
import { type PackId, type Session, sessionKey } from "./types";

export type SessionOption = { key: string; label: string };

const clock = (epoch: number, zone: string) => {
  const at = Temporal.Instant.fromEpochMilliseconds(
    epoch * 1000,
  ).toZonedDateTimeISO(zone);
  const minute = String(at.minute).padStart(2, "0");
  return `${at.hour % 12 || 12}:${minute} ${at.hour < 12 ? "AM" : "PM"}`;
};

/** The arena's unstarted sessions this week, in time order; [] when the arena is stale or not loaded.
 *  "Mon, Dec 14 · 6:00 AM to 7:15 AM", with " · Rink 2" on a day the arena runs more than one sheet. */
export function arenaOptions(week: ArenaWeek, now: number): SessionOption[] {
  if (!loaded(week)) return [];
  const zone = week.pack.timeZone;
  const sheets = new Map<string, Set<string>>();
  const mine = week.sessions.filter((s) => s.rinkId === week.rink.id);
  for (const s of mine) {
    const date = localDate(s.startsAt, zone);
    sheets.set(date, (sheets.get(date) ?? new Set()).add(s.surface ?? ""));
  }
  const seen = new Set<string>();
  const options: SessionOption[] = [];
  const ordered = mine.toSorted(
    (a: Session, b: Session) =>
      a.startsAt - b.startsAt ||
      a.endsAt - b.endsAt ||
      (a.surface ?? "").localeCompare(b.surface ?? ""),
  );
  for (const s of ordered) {
    const key = sessionKey(s);
    if (s.startsAt * 1000 <= now || seen.has(key)) continue;
    seen.add(key);
    const date = localDate(s.startsAt, zone);
    const surface =
      (sheets.get(date)?.size ?? 0) > 1 && s.surface ? ` · ${s.surface}` : "";
    options.push({
      key,
      label: `${dayLabel(date)} · ${clock(s.startsAt, zone)} to ${clock(s.endsAt, zone)}${surface}`,
    });
  }
  return options;
}

/** Who is going to each session of an arena's week, in the order they joined. */
export function goingFor(
  sql: Pick<SqlStorage, "exec">,
  packId: PackId,
  monday: string,
  rinkId: string,
): Map<string, string[]> {
  const going = new Map<string, string[]>();
  for (const row of sql
    .exec<{ session_key: string; user_id: string }>(
      "SELECT session_key, user_id FROM sp_going WHERE pack_id = ? AND week_start = ? AND rink_id = ? ORDER BY joined_at, rowid",
      packId,
      monday,
      rinkId,
    )
    .toArray())
    going.set(row.session_key, [
      ...(going.get(row.session_key) ?? []),
      row.user_id,
    ]);
  return going;
}

/** Sets the member's picks among `offered` to `picked`, keeping joined_at for kept picks. Bumps sp_arenas.going_rev and
 *  re-syncs the arena posts only on change. InputError when picked is not inside offered. Caller's transaction. */
export function setPicks(
  core: Core,
  monday: string,
  rinkId: string,
  userId: string,
  offered: string[],
  picked: string[],
  now: number,
): boolean {
  const sql = core.storage.sql;
  const pack = spSettings(sql).area;
  if (!pack) throw new InputError("This button expired.");
  if (!picked.every((key) => offered.includes(key)))
    throw new InputError("Choose from the sessions listed.");
  const mine = new Set(
    [...goingFor(sql, pack, monday, rinkId)]
      .filter(([key, users]) => offered.includes(key) && users.includes(userId))
      .map(([key]) => key),
  );
  const wanted = new Set(picked);
  const added = [...wanted].filter((key) => !mine.has(key));
  const dropped = [...mine].filter((key) => !wanted.has(key));
  if (!added.length && !dropped.length) return false;
  for (const key of dropped)
    sql.exec(
      "DELETE FROM sp_going WHERE pack_id = ? AND session_key = ? AND user_id = ?",
      pack,
      key,
      userId,
    );
  for (const key of added)
    sql.exec(
      "INSERT INTO sp_going (pack_id, week_start, rink_id, session_key, user_id, joined_at) VALUES (?, ?, ?, ?, ?, ?)",
      pack,
      monday,
      rinkId,
      key,
      userId,
      now,
    );
  sql.exec(
    "INSERT INTO sp_arenas (pack_id, week_start, rink_id, going_rev) VALUES (?, ?, ?, 1) ON CONFLICT(pack_id, week_start, rink_id) DO UPDATE SET going_rev = going_rev + 1",
    pack,
    monday,
    rinkId,
  );
  syncArenaPosts(core, now);
  return true;
}

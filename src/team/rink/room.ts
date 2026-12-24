import { lockerRoomName, ROOM_MAX } from "../../copy";
import { InputError } from "../../errors";
import { spellingsOf } from "../../people/facts";
import { sha256Hex } from "../../sha256";
import { refreshGameCard } from "../card-post";
import { queueGameDayEdits } from "../nudges";
import { teamAccount } from "../ranks";
import { postedRoom } from "./assignment";

type Sql = Pick<SqlStorage, "exec">;

export type TeamRoom = {
  label: string | null;
  source: "official" | "schedule" | "team" | null;
  reportedBy: string | null;
  reportedAt: number | null;
  revision: string;
  canReport: boolean;
};

type RoomRow = {
  id: string;
  team_id: string;
  rink: string;
  ends_at: number;
  status: string;
  locker_room: string;
  locker_by: string;
  event_rink: string | null;
  sheet: string | null;
  posted: string | null;
  label: string | null;
  reporter: string | null;
  name?: string | null;
  reported_at: number | null;
  version: number | null;
};

// Read the team's side of the current rink match even when a captain's
// schedule edit is being held for review or the game has already started.
function rows(sql: Sql, ids: readonly string[]) {
  if (!ids.length) return [];
  const found = sql
    .exec<RoomRow>(
      `SELECT g.id, g.team_id, g.rink, g.ends_at, g.status, g.locker_room, g.locker_by,
            e.rink AS event_rink, e.sheet, e.locker_room AS posted, r.label, r.reported_at, r.version, p.id AS reporter
       FROM games g JOIN teams t ON t.id=g.team_id AND t.archived_at IS NULL
       LEFT JOIN game_rink_events e ON e.game_id=g.id AND e.team_id=g.team_id AND e.gone_at IS NULL
       LEFT JOIN game_room_reports r ON r.game_id=g.id
       LEFT JOIN people p ON p.id=r.reported_by AND p.merged_into IS NULL
      WHERE g.archived_at IS NULL AND g.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(ids),
    )
    .toArray();
  const names = spellingsOf(
    sql,
    found.flatMap((row) => (row.reporter ? [row.reporter] : [])),
  );
  return found.map((row) => ({
    ...row,
    name: names.get(row.reporter ?? "")?.[0] ?? null,
  }));
}

function scheduleOf(row: RoomRow) {
  // The schedule keeps its last rink value as history. Only the live match
  // can still vouch for a room from that source.
  const stored = row.locker_room.trim() || null;
  const scheduled = row.locker_by === "person" ? stored : null;
  const official =
    postedRoom(row.rink, row.event_rink, row.sheet, row.posted) ??
    (row.locker_by === "league" ? stored : null);
  return { official, scheduled };
}

/** Public schedule labels never include a team report or an attribution. */
export function scheduleRooms(sql: Sql, ids: readonly string[]) {
  return new Map(
    rows(sql, ids).map((row) => {
      const { official, scheduled } = scheduleOf(row);
      return [row.id, official ?? scheduled] as const;
    }),
  );
}

export function scheduleRoom(sql: Sql, gameId: string) {
  return scheduleRooms(sql, [gameId]).get(gameId) ?? null;
}

function roomOf(row: RoomRow, now: number): TeamRoom {
  const { official, scheduled } = scheduleOf(row);
  const canReport =
    !official &&
    row.status === "scheduled" &&
    row.ends_at > now &&
    !!row.rink.trim();
  const team = canReport ? row.label : null;
  const name = team && row.name?.trim();
  return {
    label: official || team || scheduled,
    source: official
      ? "official"
      : team
        ? "team"
        : scheduled
          ? "schedule"
          : null,
    reportedBy:
      name &&
      !/[@<>\p{C}]|\d{15,}|^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(
        name,
      )
        ? name
        : null,
    reportedAt: team ? row.reported_at : null,
    revision: canReport
      ? sha256Hex(
          new TextEncoder().encode(
            JSON.stringify([row.team_id, row.id, row.version]),
          ),
        ).slice(0, 20)
      : "",
    canReport,
  };
}

/** For a list already scoped to the reader's teams. Never include a guest game. */
export function teamRooms(sql: Sql, ids: readonly string[], now: number) {
  return new Map(rows(sql, ids).map((row) => [row.id, roomOf(row, now)]));
}

/** Private rendering after the reader's membership has been established. */
export function teamRoom(sql: Sql, gameId: string, now: number) {
  return teamRooms(sql, [gameId], now).get(gameId);
}

/** Recheck the reader on a retry as well as the original submission. */
export function memberRoom(
  sql: Sql,
  gameId: string,
  personId: string,
  now: number,
  roles?: string[],
) {
  const row = rows(sql, [gameId])[0];
  if (!row || !teamAccount(sql, personId, row.team_id, roles))
    throw new InputError("Game not found.");
  return roomOf(row, now);
}

export function refreshRoom(sql: Sql, gameId: string) {
  sql.exec(
    "UPDATE games SET gameday_revision=gameday_revision+1 WHERE id=?",
    gameId,
  );
  queueGameDayEdits(sql, gameId);
}

/** Called inside the Workshop transaction by the private Discord and web forms. */
export function reportRoom(
  sql: Sql,
  gameId: string,
  personId: string,
  raw: string,
  revision: string,
  now: number,
  roles?: string[],
): TeamRoom {
  const current = memberRoom(sql, gameId, personId, now, roles);
  if (current.source === "official")
    throw new InputError("The rink posted a room.");
  if (!current.canReport) throw new InputError("Room sharing is closed.");
  const label = typeof raw === "string" ? raw.trim() : "";
  if (
    !label ||
    label.length > ROOM_MAX ||
    !/^[\p{L}\p{M}\p{N} #’'&-]+$/u.test(label) ||
    !/[\p{L}\p{N}]/u.test(label) ||
    /\d{15,}/.test(label) ||
    /^(?:tba|tbd|unknown|unassigned|(?:locker\s*room|lr|room)?\s*#?\s*0+)$/i.test(
      label,
    )
  )
    throw new InputError("Enter a room number or name.", "room");
  if (revision !== current.revision)
    throw new InputError("The room changed. Check it again.", "revision");
  if (
    current.source === "team" &&
    lockerRoomName(current.label ?? "") === lockerRoomName(label)
  )
    return current;
  sql.exec(
    `INSERT INTO game_room_reports (game_id, label, reported_by, reported_at) VALUES (?,?,?,?)
     ON CONFLICT(game_id) DO UPDATE SET version=version+1, label=excluded.label,
       reported_by=excluded.reported_by, reported_at=excluded.reported_at`,
    gameId,
    label,
    personId,
    now,
  );
  refreshRoom(sql, gameId);
  // The team's ticket says the room. The rink's own change redraws every post of the game itself.
  refreshGameCard(sql, gameId);
  return memberRoom(sql, gameId, personId, now, roles);
}

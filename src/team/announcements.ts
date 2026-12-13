import {
  ANNOUNCEMENT_MISSING,
  announcementTextError,
} from "../core/game-announcements";
import { InputError } from "../errors";
import { onGameMerged } from "./league/game-merged";
import { teamMembership } from "./league/matching";

type Sql = Pick<SqlStorage, "exec">;

export { ANNOUNCEMENT_MAX } from "../core/game-announcements";
export type GameAnnouncement = {
  id: string;
  gameId: string;
  text: string;
  audience: "team";
  by: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
};

type Row = {
  id: string;
  game_id: string;
  text: string;
  updated_by: string;
  name: string | null;
  created_at: number;
  updated_at: number;
  version: number;
};

/** Only the latest writer's current roster name may appear. Never fall back to account details. */
function author(row: Row, members: Set<string>) {
  const name = row.name?.trim();
  return name &&
    members.has(row.updated_by) &&
    name !== row.updated_by &&
    !/@|\d{15,}|^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(name)
    ? name
    : null;
}

/** Used only after a current roster or management grant. The game and team must still agree. */
export function gameAnnouncements(
  sql: Sql,
  teamId: string,
  gameId: string,
  id?: string,
): GameAnnouncement[] {
  const rows = sql
    .exec<Row>(
      `SELECT a.id, a.game_id, a.text, a.updated_by, p.name, a.created_at, a.updated_at, a.version
     FROM game_announcements a
     JOIN games g ON g.id = a.game_id AND g.team_id = a.team_id AND g.archived_at IS NULL
     JOIN teams t ON t.id = a.team_id AND t.archived_at IS NULL
     LEFT JOIN people p ON p.id = a.updated_by AND p.merged_into IS NULL
     WHERE a.team_id = ? AND a.game_id = ? AND a.text IS NOT NULL ${id === undefined ? "" : "AND a.id = ?"}
     ORDER BY a.updated_at DESC, a.change_number DESC, a.id`,
      teamId,
      gameId,
      ...(id === undefined ? [] : [id]),
    )
    .toArray();
  if (!rows.length) return [];
  const members = new Set(teamMembership(sql, teamId).map((m) => m.personId));
  return rows.map((row) => ({
    id: row.id,
    gameId: row.game_id,
    text: row.text,
    audience: "team",
    by: author(row, members),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  }));
}

type Change =
  | { action: "announcement-add"; id: string; text: string }
  | {
      action: "announcement-edit";
      id: string;
      expectedVersion: number;
      text: string;
    }
  | { action: "announcement-remove"; id: string; expectedVersion: number };

export const isAnnouncement = (action: unknown): action is Change["action"] =>
  action === "announcement-add" ||
  action === "announcement-edit" ||
  action === "announcement-remove";

function message(input: string) {
  const error = announcementTextError(input);
  if (error) throw new InputError(error, "text");
  return input.trim();
}

/** Game Day has authorized this one team and game. Writes never touch a post, notification or game note. */
export function changeAnnouncement(
  sql: Sql,
  actor: { teamId: string; gameId: string; personId: string },
  change: Change,
  now: number,
) {
  const { teamId, gameId, personId } = actor;
  const { id } = change;
  const read = () => gameAnnouncements(sql, teamId, gameId, id)[0];
  const before = read();
  const missing = () => new InputError(ANNOUNCEMENT_MISSING);
  if (change.action === "announcement-add") {
    const text = message(change.text);
    // Remember the id even after removal, so a late offline add cannot bring a withdrawn notice back.
    if (
      !sql.exec(
        `INSERT INTO game_announcements
       (id,team_id,game_id,text,created_at,created_by,updated_at,updated_by,change_number)
       SELECT ?,team_id,id,?,?,?,?,?,gameday_revision+1 FROM games
       WHERE id=? AND team_id=? AND archived_at IS NULL ON CONFLICT(id) DO NOTHING`,
        id,
        text,
        now,
        personId,
        now,
        personId,
        gameId,
        teamId,
      ).rowsWritten
    ) {
      if (!before) throw missing();
      return { saved: true, changed: false, current: before } as const;
    }
  } else {
    if (!before) throw missing();
    if (before.version !== change.expectedVersion)
      return {
        conflict: { current: before, by: before.by, at: before.updatedAt },
      } as const;
    const text =
      change.action === "announcement-remove" ? null : message(change.text);
    if (text === before.text)
      return { saved: true, changed: false, current: before } as const;
    sql.exec(
      `UPDATE game_announcements SET text=?, updated_at=?,updated_by=?,version=version+1,
        change_number=(SELECT gameday_revision+1 FROM games WHERE id=?)
       WHERE id=? AND team_id=? AND game_id=?`,
      text,
      now,
      personId,
      gameId,
      id,
      teamId,
      gameId,
    );
  }
  return { saved: true, changed: true, current: read() ?? null } as const;
}

onGameMerged(
  "game_announcements",
  (sql, from, to) => {
    sql.exec(
      `UPDATE game_announcements SET game_id = ?, version = version + 1
     WHERE game_id = ? AND team_id = (SELECT team_id FROM games WHERE id = ?)`,
      to,
      from,
      to,
    );
  },
  { tables: ["game_announcements"] },
);

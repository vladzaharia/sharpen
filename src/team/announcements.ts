import { REQUEST_OUT_OF_DATE } from "../copy";
import {
  ANNOUNCEMENT_MISSING,
  announcementTextError,
} from "../core/game-announcements";
import { InputError } from "../errors";
import { spellingsOf } from "../people/facts";
import type { Who } from "./games";
import { onGameMerged } from "./league/game-merged";
import { teamMembership } from "./league/matching";

type Sql = Pick<SqlStorage, "exec">;

/** More than one game has news for, and short enough to read. */
export const MAX_GAME_ANNOUNCEMENTS = 20;
/** Removed ones are kept for late deliveries, so adding and removing needs its own bound. */
const MAX_GAME_ANNOUNCEMENT_ROWS = 100;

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
  /** Only on a viewer's game read. The announcement stays in the list. */
  dismissed?: boolean;
  canBlock?: true;
};

type Row = {
  id: string;
  game_id: string;
  text: string;
  updated_by: string;
  writer_id: string | null;
  created_at: number;
  updated_at: number;
  version: number;
  dismissed: number;
  sender: string | null;
};

/** The latest writer, while on the team, by the name every other screen shows. Never an id or an address. */
function author(row: Row, name: string | undefined, members: Set<string>) {
  return name &&
    members.has(row.updated_by) &&
    name !== row.updated_by &&
    !/@|\d{15,}|^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(name)
    ? name
    : null;
}

// Every lookup uses the viewer's account and a live game that still belongs to the named team.
const ACTIVE_ANNOUNCEMENTS = `FROM game_announcements a
  JOIN games g ON g.id = a.game_id AND g.team_id = a.team_id AND g.archived_at IS NULL
  JOIN teams t ON t.id = a.team_id AND t.archived_at IS NULL
  LEFT JOIN profiles writer ON writer.person_id=a.updated_by
  LEFT JOIN announcement_dismissals d ON d.announcement_id = a.id AND d.version = a.version AND d.discord_id = ?1`;
const FOR_GAME = `WHERE a.team_id = ? AND a.game_id = ? AND a.text IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM person_blocks b WHERE
    (b.owner=?1 AND b.target=writer.discord_id) OR (b.owner=writer.discord_id AND b.target=?1))`;

/** Used only after a current roster or management grant. The game and team must still agree. */
export function gameAnnouncements(
  sql: Sql,
  teamId: string,
  gameId: string,
  {
    id,
    actorId,
    writerId,
  }: { id?: string; actorId?: string; writerId?: string } = {},
): GameAnnouncement[] {
  const rows = sql
    .exec<Row>(
      `SELECT a.id, a.game_id, a.text, a.updated_by, p.id AS writer_id, a.created_at, a.updated_at, a.version,
             writer.discord_id AS sender, d.version IS NOT NULL AS dismissed
     ${ACTIVE_ANNOUNCEMENTS}
     LEFT JOIN people p ON p.id = a.updated_by AND p.merged_into IS NULL
     ${FOR_GAME} ${id === undefined ? "" : "AND a.id = ?"}
     ORDER BY a.updated_at DESC, a.change_number DESC, a.id`,
      actorId ?? writerId ?? null,
      teamId,
      gameId,
      ...(id === undefined ? [] : [id]),
    )
    .toArray();
  if (!rows.length) return [];
  const members = new Set(teamMembership(sql, teamId).map((m) => m.personId));
  const names = spellingsOf(
    sql,
    rows.flatMap((row) => (row.writer_id ? [row.writer_id] : [])),
  );
  return rows.map((row) => ({
    id: row.id,
    gameId: row.game_id,
    text: row.text,
    audience: "team",
    by: author(row, names.get(row.writer_id ?? "")?.[0], members),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    ...(actorId && { dismissed: Boolean(row.dismissed) }),
    ...(actorId &&
      row.sender &&
      actorId !== row.sender && { canBlock: true as const }),
  }));
}

/** A personal dismissal doesn't change the team's revision. Include only this account's versions on a poll. */
export function dismissedAnnouncements(
  sql: Sql,
  teamId: string,
  gameId: string,
  actorId: string,
) {
  return sql
    .exec<{ id: string; version: number }>(
      `SELECT a.id, a.version ${ACTIVE_ANNOUNCEMENTS} ${FOR_GAME} AND d.version IS NOT NULL`,
      actorId,
      teamId,
      gameId,
    )
    .toArray();
}

/** Recheck access and the exact version inside the Workshop transaction, even for a retry. */
export function dismissAnnouncement(
  sql: Sql,
  who: Who,
  input: Record<string, unknown>,
) {
  const { team, gameId, announcementId: id, expectedVersion } = input;
  if (
    typeof team !== "string" ||
    !team ||
    typeof gameId !== "string" ||
    !gameId ||
    typeof id !== "string" ||
    !id ||
    !Number.isSafeInteger(expectedVersion)
  )
    throw new InputError(REQUEST_OUT_OF_DATE);
  if (!who.access.manager && !who.rank(team)) return false;
  const [notice] = sql
    .exec(
      `SELECT d.version ${ACTIVE_ANNOUNCEMENTS} ${FOR_GAME} AND a.id = ? AND a.version = ?`,
      who.actorId,
      team,
      gameId,
      id,
      expectedVersion,
    )
    .toArray();
  if (!notice) return false;
  if (notice.version === null)
    sql.exec(
      "INSERT INTO announcement_dismissals (announcement_id, discord_id, version) VALUES (?, ?, ?)",
      id,
      who.actorId,
      expectedVersion,
    );
  return true;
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

/** The word's messages in the team channel follow it: edited, or taken down when it is removed. */
function wordMessages(sql: Sql, id: string, removed: boolean) {
  const mine = "module = 'team' AND substr(id, 1, length(?1)) = ?1";
  const prefix = `word:${id}:`;
  sql.exec(`UPDATE posts SET revision = revision + 1 WHERE ${mine}`, prefix);
  if (!removed) return;
  sql.exec(
    `INSERT OR IGNORE INTO post_strays (message_id, channel_id, post_id)
     SELECT message_id, channel_id, id FROM posts WHERE ${mine} AND message_id IS NOT NULL`,
    prefix,
  );
  // One on its way out stays, and is edited to say it was taken down once it has arrived.
  sql.exec(
    `UPDATE posts SET active = 0 WHERE ${mine} AND (message_id IS NOT NULL OR send_channel IS NULL)`,
    prefix,
  );
}

/** Game Day has authorized this one team and game. Writes never touch a notification or game note, and no post but the word's own. */
export function changeAnnouncement(
  sql: Sql,
  actor: {
    teamId: string;
    gameId: string;
    personId: string;
    discordId?: string;
  },
  change: Change,
  now: number,
) {
  const { teamId, gameId, personId } = actor;
  const { id } = change;
  const read = () =>
    gameAnnouncements(sql, teamId, gameId, {
      id,
      writerId: actor.discordId,
    })[0];
  const before = read();
  const missing = () => new InputError(ANNOUNCEMENT_MISSING);
  if (change.action === "announcement-add") {
    const text = message(change.text);
    const count = sql
      .exec<{ live: number; rows: number }>(
        "SELECT COUNT(text) AS live, COUNT(*) AS rows FROM game_announcements WHERE team_id = ? AND game_id = ?",
        teamId,
        gameId,
      )
      .one();
    if (
      !before &&
      (count.live >= MAX_GAME_ANNOUNCEMENTS ||
        count.rows >= MAX_GAME_ANNOUNCEMENT_ROWS)
    )
      throw new InputError("This game has too many announcements.");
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
    wordMessages(sql, id, text === null);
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

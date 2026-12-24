import { InputError } from "../model";
import { adoptMethod } from "./roster";
import { lineupSettings } from "./smartmatch/method";

type Sql = Pick<SqlStorage, "exec">;

/** Keep an untouched Workshop empty. Only an explicit platform change stores a row. */
export const serverHoneEnabled = (sql: Sql) =>
  sql
    .exec<{ enabled: number }>("SELECT enabled FROM server_hone WHERE id = 1")
    .toArray()[0]?.enabled !== 0;

/**
 * Rally polls by game revision, even for a game without a draft. Only rebuild
 * upcoming drafts. Published lines and a captain's pending edits stay intact.
 */
export function refreshHone(sql: Sql, now: number, teamId?: string) {
  const affected =
    teamId === undefined
      ? "team_id NOT IN (SELECT team_id FROM team_hone WHERE enabled = 0)"
      : "team_id = ?";
  const ids = teamId === undefined ? [] : [teamId];
  sql.exec(
    `UPDATE games SET gameday_revision = gameday_revision + 1
     WHERE archived_at IS NULL AND ${affected}`,
    ...ids,
  );
  for (const { game_id } of sql
    .exec<{ game_id: string }>(
      `SELECT game_id FROM rosters JOIN games ON games.id = rosters.game_id
     WHERE state = 'draft' AND paused = 0 AND starts_at > ? AND archived_at IS NULL
       AND status NOT IN ('final','forfeit') AND ${affected}`,
      now,
      ...ids,
    )
    .toArray())
    adoptMethod(sql, game_id, now, teamId !== undefined);
}

/** The platform operator's decision never overwrites an individual team's settings. */
export function setServerHone(
  storage: DurableObjectStorage,
  enabled: boolean,
  now: number,
  teamsBroken: boolean,
) {
  storage.sql.exec(
    `INSERT INTO server_hone (id, enabled) VALUES (1, ?)
     ON CONFLICT (id) DO UPDATE SET enabled = excluded.enabled`,
    Number(enabled),
  );
  if (teamsBroken) storage.kv.put("pending-hone-refresh", true);
  else refreshHone(storage.sql, now);
}

/** A platform change may have arrived while the team's tables were unavailable. */
export function finishHoneRefresh(storage: DurableObjectStorage, now: number) {
  if (!storage.kv.get("pending-hone-refresh")) return;
  storage.transactionSync(() => {
    refreshHone(storage.sql, now);
    storage.kv.delete("pending-hone-refresh");
  });
}

/** Called only from the administrator's dashboard write, in the same transaction as its audit. */
export function setTeamHone(
  sql: Sql,
  teamId: string,
  action: "hone" | "hone-plus" | "film-auto",
  enabled: unknown,
  by: string,
  now: number,
) {
  if (typeof enabled !== "boolean") throw new InputError("Choose on or off.");
  if (
    !sql
      .exec("SELECT 1 FROM teams WHERE id = ? AND archived_at IS NULL", teamId)
      .toArray().length
  )
    throw new InputError("Team not found.");
  const {
    serverHoneEnabled,
    options,
    honePlusEnabled,
    honePlusGranted,
    filmAuto,
  } = lineupSettings(sql, teamId);
  const film = action === "film-auto";
  if (
    (action === "hone-plus" && !honePlusGranted) ||
    (film && !honePlusEnabled)
  )
    throw new InputError("This option is unavailable.");
  if (!serverHoneEnabled) throw new InputError("Hone is off for this server.");
  const plus = action === "hone-plus";
  if (plus && !options.honeEnabled)
    throw new InputError("Hone is off for this team.");
  const before = film ? filmAuto : plus ? honePlusEnabled : options.honeEnabled;
  if (enabled === before) return;
  const column = film ? "film_auto" : plus ? "plus_enabled" : "enabled";
  sql.exec(
    `INSERT INTO team_hone (team_id, ${column}) VALUES (?, ?)
     ON CONFLICT (team_id) DO UPDATE SET ${column} = excluded.${column}`,
    teamId,
    Number(enabled),
  );
  // Automatic film starts from now, never with the games already played.
  if (enabled)
    sql.exec(
      "UPDATE team_hone SET film_from = ? WHERE team_id = ?",
      now,
      teamId,
    );
  sql.exec(
    "INSERT INTO team_audit (team_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?)",
    teamId,
    action,
    String(before),
    String(enabled),
    by,
    now * 1000,
  );
  // Lineups don't change with film.
  if (!film) refreshHone(sql, now, teamId);
}

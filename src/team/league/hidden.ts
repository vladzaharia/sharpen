/**
 * League players an operator left out everywhere (`hidden_league_players`). The league's rows stay, since the
 * next import would bring them back, so every reader of what the league published asks here: "Player" and no number.
 */
import { normalizeName } from "./util";

type Sql = Pick<SqlStorage, "exec">;

export const HIDDEN_PLAYER = "Player";

/** Older steps and a wake before the steps read rosters too: nobody is hidden while the table is not there. */
export const hiddenReady = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'hidden_league_players'",
    )
    .toArray().length > 0;

export function hideLeaguePlayer(
  sql: Sql,
  key: { provider: string; leagueRef: string; playerRef: string },
) {
  // The first table keeps them out of the division tables, also after they are shown again.
  for (const table of ["forgotten_league_players", "hidden_league_players"])
    sql.exec(
      `INSERT OR IGNORE INTO ${table} (provider, league_ref, player_ref) VALUES (?, ?, ?)`,
      key.provider,
      key.leagueRef,
      key.playerRef,
    );
}

/** A Captain or a manager linked this player to somebody. Shown again only for a person with their own Discord account. */
export function showLinkedPlayer(
  sql: Sql,
  personId: string,
  key: { provider: string; league: string; player: string },
) {
  sql.exec(
    `DELETE FROM hidden_league_players WHERE provider = ? AND league_ref = ? AND player_ref = ?
       AND EXISTS (SELECT 1 FROM profiles WHERE person_id = ?)`,
    key.provider,
    key.league,
    key.player,
    personId,
  );
}

/** One player, asked by reference. */
export const isHiddenPlayer = (
  sql: Sql,
  key: { provider: string; league: string; player: string },
) =>
  hiddenReady(sql) &&
  sql
    .exec(
      "SELECT 1 FROM hidden_league_players WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      key.provider,
      key.league,
      key.player,
    )
    .toArray().length > 0;

/** The same question inside a query: each argument is a qualified column. */
export const hiddenSql = (
  sql: Sql,
  provider: string,
  leagueRef: string,
  playerRef: string,
) => (hiddenReady(sql) ? hiddenRow(provider, leagueRef, playerRef) : "0");

/** For the step that makes the table, and for `hiddenSql`. */
export const hiddenRow = (
  provider: string,
  leagueRef: string,
  playerRef: string,
) =>
  `EXISTS (SELECT 1 FROM hidden_league_players hid WHERE hid.provider = ${provider} AND hid.league_ref = ${leagueRef} AND hid.player_ref = ${playerRef})`;

/** Asked once, then answers for a whole list: what to show for a league player. */
export function leaguePrint(sql: Sql) {
  const hidden = new Set(
    hiddenReady(sql)
      ? sql
          .exec<{ provider: string; league_ref: string; player_ref: string }>(
            "SELECT provider, league_ref, player_ref FROM hidden_league_players",
          )
          .toArray()
          .map((row) =>
            JSON.stringify([row.provider, row.league_ref, row.player_ref]),
          )
      : [],
  );
  return (
    provider: string | null,
    leagueRef: string | null,
    playerRef: string | null | undefined,
    name: string,
    number = "",
  ) =>
    hidden.has(JSON.stringify([provider, leagueRef, playerRef]))
      ? { name: HIDDEN_PLAYER, number: "" }
      : { name, number };
}

/** For sentences stored from a sheet, which carry no reference: a hidden player's published name and its number go. */
export function hiddenText(sql: Sql) {
  const names = sql
    .exec<{ name: string }>(
      `SELECT p.name FROM league_players p WHERE ${hiddenSql(sql, "p.provider", "p.league_ref", "p.player_ref")}`,
    )
    .toArray()
    .flatMap((row) => [row.name.trim(), normalizeName(row.name)])
    .filter(Boolean)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!names.length) return <T>(value: T) => value;
  const found = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${names.join("|")})(?![\\p{L}\\p{N}])(?: #\\d+)?`,
    "giu",
  );
  const scrub = <T>(value: T): T =>
    (typeof value === "string"
      ? value.replace(found, HIDDEN_PLAYER)
      : Array.isArray(value)
        ? value.map(scrub)
        : value) as T;
  return scrub;
}

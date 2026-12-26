/**
 * League players an operator left out everywhere (`forgotten_league_players.hidden`). The league's rows stay, since the
 * next import would bring them back, so every reader of what the league published asks here: "Player" and no number.
 */
import { normalizeName } from "./util";

type Sql = Pick<SqlStorage, "exec">;

export const HIDDEN_PLAYER = "Player";

export function hideLeaguePlayer(
  sql: Sql,
  key: { provider: string; leagueRef: string; playerRef: string },
) {
  sql.exec(
    `INSERT INTO forgotten_league_players (provider, league_ref, player_ref, hidden) VALUES (?, ?, ?, 1)
     ON CONFLICT (provider, league_ref, player_ref) DO UPDATE SET hidden = 1`,
    key.provider,
    key.leagueRef,
    key.playerRef,
  );
}

/** The same question inside a query: each argument is a column or a parameter, always qualified. */
export const hiddenSql = (
  provider: string,
  leagueRef: string,
  playerRef: string,
) =>
  `EXISTS (SELECT 1 FROM forgotten_league_players hid WHERE hid.hidden = 1 AND hid.provider = ${provider} AND hid.league_ref = ${leagueRef} AND hid.player_ref = ${playerRef})`;

/** Asked once, then answers for a whole list: what to show for a league player. */
export function leaguePrint(sql: Sql) {
  const hidden = new Set(
    sql
      .exec<{ provider: string; league_ref: string; player_ref: string }>(
        "SELECT provider, league_ref, player_ref FROM forgotten_league_players WHERE hidden = 1",
      )
      .toArray()
      .map((row) =>
        JSON.stringify([row.provider, row.league_ref, row.player_ref]),
      ),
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
      `SELECT p.name FROM league_players p WHERE ${hiddenSql("p.provider", "p.league_ref", "p.player_ref")}`,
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

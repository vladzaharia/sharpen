/**
 * Where each of a game's time, rink and locker room last came from (a person, the league, the rink), and what each
 * automated source last said. No game logic and no imports from the game files, so the game writers can use it.
 */
type Sql = Pick<SqlStorage, "exec">;

export type Provenance = "league" | "rink" | "person";
export type Field = "time" | "rink" | "locker_room";
export type Source = "league" | "rink";

/** The `games` column naming who last set a field, and when. */
export const BY = {
  time: "time_by",
  rink: "rink_by",
  locker_room: "locker_by",
} as const;
export const AT = {
  time: "time_at",
  rink: "rink_at",
  locker_room: "locker_at",
} as const;
/** A source value is applied this long before the start when nobody has answered. */
export const ANSWER_SECONDS = 3 * 3600;

export type Seen = {
  /** The source's value differs from its own previous one (or it had none). */
  changed: boolean;
  first: boolean;
  /** Our clock when the source's value last changed. */
  seenAt: number;
  /** The source's own clock for that change, when it has one. */
  changedAt: number | null;
};

/**
 * Records what a source says about a field. Only a change moves `seen_at`, so a source that repeats an old value
 * never counts as newer than the other one. Safe to repeat.
 */
export function seen(
  sql: Sql,
  gameId: string,
  field: Field,
  source: Source,
  value: string,
  now: number,
  changedAt: number | null,
): Seen {
  const last = sql
    .exec<{ value: string; seen_at: number; changed_at: number | null }>(
      "SELECT value, seen_at, changed_at FROM game_field_values WHERE game_id = ? AND field = ? AND source = ?",
      gameId,
      field,
      source,
    )
    .toArray()[0];
  if (last && last.value === value)
    return {
      changed: false,
      first: false,
      seenAt: last.seen_at,
      changedAt: last.changed_at,
    };
  sql.exec(
    `INSERT INTO game_field_values (game_id, field, source, value, seen_at, changed_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(game_id, field, source) DO UPDATE SET value = excluded.value, seen_at = excluded.seen_at, changed_at = excluded.changed_at`,
    gameId,
    field,
    source,
    value,
    now,
    changedAt,
  );
  return { changed: true, first: !last, seenAt: now, changedAt };
}

/** The subject of a question about a rink value: it is its own question, apart from the league's (`game:<id>`). */
export const questionSubject = (gameId: string, source: Source) =>
  source === "rink" ? `game:${gameId}:rink` : `game:${gameId}`;

/**
 * Whether the rink schedule already tells a game's time, so the league's pre-game read can be left out: the game is
 * matched to a live rink event whose feed was read less than three hours before `now`.
 */
export function rinkCovers(sql: Sql, gameId: string, now: number): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM game_rink_events WHERE game_id = ? AND gone_at IS NULL AND fetched_at > ? LIMIT 1",
        gameId,
        now - ANSWER_SECONDS,
      )
      .toArray().length > 0
  );
}

/**
 * A person typed a field: each source's last value that differs from it is answered "keep mine" on the spot, so the same
 * unchanged value never asks again and only a new value from that source does. An open question about it is answered
 * the same way.
 */
export function releaseTyped(
  sql: Sql,
  gameId: string,
  touched: ReadonlySet<string>,
  now: number,
  actor: string,
) {
  const game = sql
    .exec<{
      starts_at: number;
      rink: string;
      locker_room: string;
    }>("SELECT starts_at, rink, locker_room FROM games WHERE id = ?", gameId)
    .toArray()[0];
  if (!game) return;
  for (const [key, field, typed] of [
    ["time", "time", String(game.starts_at)],
    ["rink", "rink", game.rink],
    ["lockerRoom", "locker_room", game.locker_room],
  ] as const) {
    if (!touched.has(key)) continue;
    const values = sql
      .exec<{ source: Source; value: string }>(
        "SELECT source, value FROM game_field_values WHERE game_id = ? AND field = ?",
        gameId,
        field,
      )
      .toArray();
    for (const { source, value } of values) {
      // The value this source has now is answered "keep mine"; a new value from it asks again.
      sql.exec(
        "UPDATE game_field_values SET kept = ? WHERE game_id = ? AND field = ? AND source = ?",
        value === typed ? null : value,
        gameId,
        field,
        source,
      );
      sql.exec(
        "UPDATE league_review SET decision = 'keep', decided_by = ?, decided_at = ?, updated_at = ?, detail = json_set(detail, '$.kept', ?) WHERE kind = 'edited' AND subject = ? AND field = ? AND decision IS NULL",
        actor,
        now,
        now,
        value,
        questionSubject(gameId, source),
        field,
      );
    }
  }
}

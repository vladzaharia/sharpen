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

/**
 * A person typed a field, so a question about it is stale: close it. The next change from a source asks again with
 * the new pair.
 */
export function releaseTyped(
  sql: Sql,
  gameId: string,
  touched: ReadonlySet<string>,
  now: number,
  actor: string,
) {
  for (const [key, field] of [
    ["time", "time"],
    ["rink", "rink"],
    ["lockerRoom", "locker_room"],
  ] as const)
    if (touched.has(key))
      sql.exec(
        "UPDATE league_review SET decision = 'closed', decided_by = ?, decided_at = ?, updated_at = ? WHERE kind = 'edited' AND subject = ? AND field = ? AND decision IS NULL AND json_extract(detail, '$.source') IS NOT NULL",
        actor,
        now,
        now,
        `game:${gameId}`,
        field,
      );
}

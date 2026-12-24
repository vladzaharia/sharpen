import type { SuspensionRow } from "./discipline";

type Sql = Pick<SqlStorage, "exec">;

/** The kind of a held suspension in the league review. */
export const SUSPENSION_KIND = "suspension";

// Standing (design 18.6).

/** One active suspension: its own games and the next games of its origin team it covers. */
export type StandingItem = {
  id: string;
  /** Null while the origin is unknown: nothing counts. */
  teamId: string | null;
  openEnded: boolean;
  owed: number;
  served: number;
  /** Games still owed; null while open-ended. */
  left: number | null;
  covered: string[];
};

export type Standing = {
  items: StandingItem[];
  owed: number;
  served: number;
  remaining: number;
  openEnded: boolean;
  covered: string[];
  warnings: ("origin-unknown" | "held" | "list-incomplete")[];
};

export const FIFO = "ORDER BY on_date, created_at, id";

/** The first read of a league's suspensions list has not reached its end (a page refused, failed or still to come). */
function listIncomplete(sql: Sql) {
  return (
    sql
      .exec(
        "SELECT 1 FROM league_jobs WHERE kind = 'suspensions' AND id GLOB 'suspensions:*:first:*' AND state <> 'done' LIMIT 1",
      )
      .toArray().length > 0
  );
}

/** Games served against one suspension: the recount's rows, and a Captain's mark counts unless the recount flagged it stale. The one place that decides. */
export function servedCount(
  sql: Pick<SqlStorage, "exec">,
  suspensionId: string,
): number {
  return sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) n FROM suspension_games WHERE suspension_id = ? AND state = 'served' AND reason <> 'ca-stale'",
      suspensionId,
    )
    .one().n;
}

/** A team's scheduled league games after a date that this person has no mark on yet, in order. */
export const upcomingGames = (
  sql: Sql,
  teamId: string,
  after: string,
  personId: string,
) =>
  sql
    .exec<{ id: string }>(
      `SELECT id FROM games WHERE team_id = ? AND kind IN ('game','playoff') AND status = 'scheduled' AND archived_at IS NULL AND local_date > ?
         AND id NOT IN (SELECT game_id FROM suspension_games WHERE person_id = ?)
       ORDER BY starts_at, id`,
      teamId,
      after,
      personId,
    )
    .toArray()
    .map((game) => game.id);

/** What a person owes now: active suspensions and their served games (the recount writes those). */
export function standing(sql: Sql, personId: string): Standing {
  const active = sql
    .exec<SuspensionRow>(
      `SELECT * FROM suspensions WHERE person_id = ? AND state = 'active' ${FIFO}`,
      personId,
    )
    .toArray();
  const servedOf = (id: string) => servedCount(sql, id);
  let owed = 0;
  let served = 0;
  let remaining = 0;
  const covered: string[] = [];
  const items: StandingItem[] = [];
  const taken = new Map<string, Set<string>>();
  for (const row of active) {
    const done = servedOf(row.id);
    served += done;
    const left = row.open_ended ? null : Math.max(0, (row.games ?? 0) - done);
    if (!row.open_ended) {
      owed += row.games ?? 0;
      remaining += left ?? 0;
    }
    const item: StandingItem = {
      id: row.id,
      teamId: row.team_id,
      openEnded: row.open_ended === 1,
      owed: row.games ?? 0,
      served: done,
      left,
      covered: [],
    };
    items.push(item);
    if (!row.team_id || left === 0) continue;
    const used = taken.get(row.team_id) ?? new Set<string>();
    taken.set(row.team_id, used);
    const next = upcomingGames(sql, row.team_id, row.on_date, personId).filter(
      (id) => !used.has(id),
    );
    for (const id of left === null ? next : next.slice(0, left)) {
      used.add(id);
      covered.push(id);
      item.covered.push(id);
    }
  }
  const warnings: Standing["warnings"] = [];
  if (active.some((row) => row.team_id === null))
    warnings.push("origin-unknown");
  if (
    sql
      .exec(
        "SELECT 1 FROM league_review WHERE kind = ? AND decision IS NULL AND json_extract(detail, '$.personId') = ? LIMIT 1",
        SUSPENSION_KIND,
        personId,
      )
      .toArray().length
  )
    warnings.push("held");
  // The league's list has not been read to its start yet: a suspension of the league's may be missing, so the league decides.
  if (listIncomplete(sql)) warnings.push("list-incomplete");
  return {
    items,
    owed,
    served,
    remaining,
    openEnded: active.some((row) => row.open_ended === 1),
    covered,
    warnings,
  };
}

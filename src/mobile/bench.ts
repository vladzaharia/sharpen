import { eligibility, startMinimum } from "../team/eligibility";
import { gameCounts, publishedLineup } from "../team/gameday-home";
import { slotTitle } from "../team/lineup-slots";
import { type Roll, shortText } from "./model";

/** Read the immutable publication, never the mutable roster or staged edits. */
export function benchSheet(sql: SqlStorage, gameId: string) {
  const publication = publishedLineup(sql, gameId);
  if (!publication?.at) return;
  const lines = publication.lines.filter(
    (line) => line.kind !== "unplaced" && line.kind !== "scratch",
  );
  const ids = lines.flatMap((line) => line.slots.map((slot) => slot.personId));
  if (!ids.length) return;
  const players = new Map(
    sql
      .exec<{ id: string; name: string; number: string }>(
        "SELECT id, name, number FROM people WHERE id IN (SELECT value FROM json_each(?))",
        JSON.stringify(ids),
      )
      .toArray()
      .map((player) => [player.id, player]),
  );
  const bench = lines.flatMap((line) => {
    const first = line.slots[0];
    if (!first) return [];
    const names = line.slots.map((spot) => {
      const player = players.get(spot.personId);
      return player
        ? [player.number && `#${player.number}`, player.name]
            .filter(Boolean)
            .join(" ")
        : "Open";
    });
    return [shortText(`${slotTitle(first.slot)} · ${names.join(" · ")}`, 500)];
  });
  return { published: publication.at * 1000, bench };
}

/** Only counts leave Rally’s signed-in view. A saved mark and a reply are different facts. */
export function rollCounts(
  sql: SqlStorage,
  gameId: string,
  teamId: string,
  now: number,
  start: number,
  end: number,
): Roll {
  const counts = gameCounts(sql, gameId, teamId);
  const arrived = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM attendance WHERE game_id = ? AND status IN ('here','late')",
      gameId,
    )
    .toArray();
  const confirmed = sql
    .exec<{ roll_call_confirmed_at: number | null }>(
      "SELECT roll_call_confirmed_at FROM games WHERE id = ?",
      gameId,
    )
    .one().roll_call_confirmed_at;
  const active = confirmed === null && now < end && start - now <= 3 * 3600;
  const minimum = active ? startMinimum(sql, gameId) : null;
  const short =
    minimum == null
      ? undefined
      : Math.max(
          0,
          minimum -
            arrived.filter(
              (row) =>
                !eligibility(sql, gameId, row.person_id).some(
                  (issue) => issue.hard,
                ),
            ).length,
        );
  return {
    expected: counts.in,
    arrived: arrived.length,
    missing: counts.noReply,
    goalies: counts.goalies.in,
    active,
    short,
  };
}

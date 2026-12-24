import { numbersOf } from "../people/facts";
import { answersFor, goaliesIn, seated } from "../team/availability";
import { teamMemberIds } from "../team/card";
import { startMinimum, suspendedAmong } from "../team/eligibility";
import { needsWrapUp, WRAP_UP_OPEN } from "../team/gameday";
import type { publishedLineup, publishedLineups } from "../team/gameday-home";
import { onIce, slotKind, slotTitle } from "../team/lineup-slots";
import { teamPlayerKinds } from "../team/positions";
import { type Roll, shortText, type TeamTask } from "./model";

/** A published position overrides the player's usual role for this game only. */
export function assignedRole(slot?: string) {
  if (!slot || !onIce(slot)) return undefined;
  return slotKind(slot) === "goal" ? "goalie" : "skater";
}

/** Read the immutable publication, never the mutable roster or staged edits. */
export function benchSheets(
  sql: SqlStorage,
  publications: ReturnType<typeof publishedLineups>,
) {
  const sheets = new Map<string, { published: number; bench: string[] }>();
  const ids = new Set<string>();
  for (const { lines } of publications.values()) {
    for (const line of lines) {
      if (line.kind === "unplaced" || line.kind === "scratch") continue;
      for (const slot of line.slots) ids.add(slot.personId);
    }
  }
  if (!ids.size) return sheets;
  // A sheet wears the numbers of its game's team.
  const teams = new Map(
    sql
      .exec<{ id: string; team_id: string }>(
        "SELECT id, team_id FROM games WHERE id IN (SELECT value FROM json_each(?))",
        JSON.stringify([...publications.keys()]),
      )
      .toArray()
      .map((game) => [game.id, game.team_id]),
  );
  const numbers = new Map(
    [...new Set(teams.values())].map((team) => [
      team,
      numbersOf(sql, [...ids], team),
    ]),
  );
  const players = new Map(
    sql
      .exec<{ id: string; name: string }>(
        "SELECT id, name FROM people WHERE id IN (SELECT value FROM json_each(?))",
        JSON.stringify([...ids]),
      )
      .toArray()
      .map((player) => [player.id, player]),
  );
  for (const [gameId, publication] of publications) {
    if (!publication.at) continue;
    const bench = publication.lines.flatMap((line) => {
      if (line.kind === "unplaced" || line.kind === "scratch") return [];
      const first = line.slots[0];
      if (!first) return [];
      const names = line.slots.map((spot) => {
        const player = players.get(spot.personId);
        const number = numbers.get(teams.get(gameId)!)?.get(spot.personId);
        return player
          ? [number && `#${number}`, player.name].filter(Boolean).join(" ")
          : "Open";
      });
      return [
        shortText(`${slotTitle(first.slot)} · ${names.join(" · ")}`, 500),
      ];
    });
    if (bench.length)
      sheets.set(gameId, { published: publication.at * 1000, bench });
  }
  return sheets;
}

/** A saved confirmation, never a full head count, hands the bench to the
 * next captain. Use Rally's own Wrap-up eligibility after the game. */
export function captainTask(
  sql: SqlStorage,
  id: string,
  confirmed: number | null,
  finished: boolean,
): TeamTask | undefined {
  if (!finished) return confirmed == null ? undefined : "bench";
  if (confirmed == null) return "attendance";
  const outstanding =
    sql
      .exec(`SELECT 1 FROM games g WHERE g.id = ? AND ${WRAP_UP_OPEN}`, id)
      .toArray().length > 0;
  return outstanding && needsWrapUp(sql, { id, confirmed })
    ? "mvp"
    : "complete";
}

/** Only counts leave Rally’s signed-in view. A saved mark and a reply are different facts. */
export function rollCounts(
  sql: SqlStorage,
  gameId: string,
  teamId: string,
  active: boolean,
  practice: boolean,
  publication?: ReturnType<typeof publishedLineup>,
): Roll {
  const expected = seated(sql, gameId);
  const arrived = new Set<string>();
  const absent = new Set<string>();
  for (const mark of sql.exec<{ person_id: string; status: string }>(
    "SELECT person_id, status FROM attendance WHERE game_id = ? AND status IS NOT NULL",
    gameId,
  )) {
    if (mark.status === "here" || mark.status === "late") {
      arrived.add(mark.person_id);
      expected.add(mark.person_id);
    } else absent.add(mark.person_id);
  }
  // A held seat awaiting reconfirmation is not coverage. A walk-on can
  // cover the net, but a no-show, an excused or a suspended player cannot.
  const suspended = suspendedAmong(sql, gameId, expected);
  const available = new Set(
    [...expected].filter((id) => !absent.has(id) && !suspended.has(id)),
  );
  const answers = answersFor(sql, gameId);
  const answered = new Set(answers.map((row) => row.person_id));
  const kinds = teamPlayerKinds(sql, teamId);
  const goalies = new Set(goaliesIn(sql, gameId, available, kinds, answers));
  for (const id of available)
    if (!answered.has(id) && kinds.get(id) === "goalie") goalies.add(id);
  for (const line of publication?.lines ?? []) {
    for (const { personId, slot } of line.slots) {
      if (!available.has(personId)) continue;
      const role = assignedRole(slot);
      if (role === "goalie") goalies.add(personId);
      else if (role === "skater" || line.kind === "scratch")
        goalies.delete(personId);
    }
  }
  const minimum = active && !practice ? startMinimum(sql, gameId) : null;
  const short =
    minimum == null
      ? undefined
      : Math.max(
          0,
          minimum - [...arrived].filter((id) => !suspended.has(id)).length,
        );
  return {
    expected: expected.size,
    arrived: arrived.size,
    missing: teamMemberIds(sql, teamId).filter((id) => !answered.has(id))
      .length,
    goalies: goalies.size,
    goaliesHere: [...goalies].filter((id) => arrived.has(id)).length,
    active,
    short,
  };
}

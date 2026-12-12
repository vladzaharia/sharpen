import { refreshGameCard } from "./card-post";
import { assignDuties } from "./duties";
import { inNestedTransaction, rosterAnswered } from "./roster";
import { joinSeat, leaveSeat, settleSeats } from "./waitlist";

type Sql = Pick<SqlStorage, "exec">;

/**
 * What follows a stored answer, in the answer's transaction: a new In takes a seat or waits,
 * Maybe or Out leaves the waitlist, the lineup hears of it, and a freed seat moves the first
 * waiting player up, and a duty its holder cannot do goes to the next in line. `joined` is true only for an In that was not In before; an In to In
 * (timing, a note, Still in) keeps its place.
 */
export function afterAnswer(
  sql: Sql,
  game: { id: string },
  personId: string,
  now: number,
  joined: boolean,
): void {
  if (joined) joinSeat(sql, game.id, personId);
  else leaveSeat(sql, game.id, personId);
  rosterAnswered(sql, game.id, personId, now);
  settleSeats(sql, game.id, now);
  refreshGameCard(sql, game.id);
  // The answer stands; a duty that cannot be settled now undoes only its own writes and is left for the sweep.
  try {
    inNestedTransaction(sql, () => assignDuties(sql, game.id, now));
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "answer_duties_failed",
        module: "team",
        game: game.id,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

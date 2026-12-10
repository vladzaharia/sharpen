import { rosterAnswered } from "./roster";
import { joinSeat, leaveSeat, settleSeats } from "./waitlist";

type Sql = Pick<SqlStorage, "exec">;

/**
 * What follows a stored answer, in the answer's transaction: a new In takes a seat or waits,
 * Maybe or Out leaves the waitlist, the lineup hears of it, and a freed seat moves the first
 * waiting player up. `joined` is true only for an In that was not In before or was reconfirming;
 * an In to In (timing, a note, Still in) keeps its place.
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
}

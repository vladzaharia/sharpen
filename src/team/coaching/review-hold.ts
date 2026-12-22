import { InputError } from "../../errors";

type Sql = Pick<SqlStorage, "exec">;

/** A game keeps its time, length, opponent and kind while its review is in progress. */
export function holdForReview(sql: Sql, teamId: string, gameId: string) {
  if (
    sql
      .exec(
        "SELECT 1 FROM hone_jobs WHERE team_id=? AND game_id=? AND state IN ('reserved','running')",
        teamId,
        gameId,
      )
      .toArray().length
  )
    throw new InputError("Wait for the film review to finish.");
}

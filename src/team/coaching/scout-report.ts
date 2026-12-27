/** What a Captain's page reads of the opponents scouted by themselves. */
import type { TeamSkating } from "./record/scout";
import type { ScoutGame } from "./scout-games";
import type { Kept } from "./scout-run";

type Sql = Pick<SqlStorage, "exec">;

/**
 * One entry for each opponent there is something to say of: figures, no film of their
 * games, or sides nobody could tell. Every other reason is no report yet.
 */
export function scoutReports(sql: Sql, teamId: string): TeamSkating[] {
  const out = new Map<string, TeamSkating>();
  const reading = new Set<string>();
  for (const { opponent, game, rows, reason } of sql
    .exec<{
      opponent: string;
      game: string;
      rows: string | null;
      reason: string | null;
    }>(
      "SELECT opponent,game,rows,reason FROM hone_scout_reads WHERE team_id=? ORDER BY opponent,at",
      teamId,
    )
    .toArray()) {
    reading.add(opponent);
    if (rows) {
      const { home, homeName, awayName, startsAt } = JSON.parse(
        game,
      ) as ScoutGame;
      const theyHome = home === opponent;
      out.set(opponent, {
        id: opponent,
        state: "figures",
        name: theyHome ? homeName : awayName,
        game: { at: startsAt, vs: theyHome ? awayName : homeName },
        ...(JSON.parse(rows) as Kept),
      });
    } else if (reason === "side" || reason === "no_sheet")
      out.set(opponent, { id: opponent, state: "sides" });
  }
  for (const { opponent } of sql
    .exec<{ opponent: string }>(
      "SELECT opponent FROM hone_scout_teams WHERE team_id=? AND reason='no_film' ORDER BY opponent",
      teamId,
    )
    .toArray())
    if (!reading.has(opponent))
      out.set(opponent, { id: opponent, state: "no_film" });
  return [...out.values()];
}

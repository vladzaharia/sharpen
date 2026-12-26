/** Which film reviews still stand or were paid for. */
import type { GameRow } from "../games";
import { budgetMonth } from "./budget";
import { unfinishedFilms } from "./budget-pricing";
import { gameRecording } from "./ice-rinks";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;

/** SQL for a job `j` that ended before anything was paid for, by the team or to
 * a provider, and not because of the recording itself. */
export const unbought = (j: string) =>
  `(${j}.state IN('cancelled','failed')
  AND coalesce(${j}.error,'') NOT IN('No recording found.','Recording already used or awaiting confirmation.')
  AND coalesce(${j}.error,'') NOT LIKE 'This film was too long to finish.%'
  AND EXISTS(SELECT 1 FROM credit_entries c WHERE c.team_id=${j}.team_id
    AND c.reference='hone:'||${j}.id AND c.state='released')
  AND NOT EXISTS(SELECT 1 FROM hone_budget_jobs b WHERE b.team_id=${j}.team_id AND b.job_id=${j}.id
    AND (b.actual IS NULL OR coalesce(b.actual->>'$.openaiMicros',0)
      +coalesce(b.actual->>'$.anthropicMicros',0)+coalesce(b.actual->>'$.recordingMicros',0)>0)))`;

/** Too many of the team's searches ran out of time this month. Counted in the
 * ledger, so that neither withdrawing the film nor deleting its game resets it:
 * 1 for film a Captain, an Alternate or the automatic order asked for, 2 for a
 * player's. A player's never limits the Captains. */
export const filmLimited = (
  sql: Sql,
  { teamId, staff, now }: Pick<CoachingActor, "teamId" | "staff" | "now">,
) =>
  sql
    .exec<{ at: number }>(
      "SELECT settled_at at FROM hone_budget_jobs WHERE team_id=? AND unfinished BETWEEN 1 AND ? AND settled_at>?",
      teamId,
      staff ? 1 : 2,
      now - 32 * 86400,
    )
    .toArray()
    .filter(({ at }) => budgetMonth(at) === budgetMonth(now)).length >=
  unfinishedFilms;

/** The team's review of another schedule entry that recorded this game's ice
 * at an overlapping time, whoever ordered it: one real game can stand twice on
 * the schedule. `gameId` is set only when that review can be opened. */
export function sheetReview(
  sql: Sql,
  game: Pick<GameRow, "id" | "team_id" | "rink" | "starts_at" | "ends_at">,
): { gameId?: string } | undefined {
  const here = gameRecording(game.rink);
  if (!here) return;
  const reviews = sql
    .exec<{
      gameId: string | null;
      open: number;
      venue: string | null;
      surface: string | null;
      rink: string | null;
    }>(
      `SELECT o.game_id gameId,
       o.state IN('complete','reserved','running','uncertain') AND g.id IS NOT NULL AND g.archived_at IS NULL open,
       o.request->>'$.recording.venue' venue,o.request->>'$.recording.surface' surface,g.rink
       FROM hone_jobs o LEFT JOIN games g ON g.id=o.game_id
       WHERE o.team_id=? AND o.game_id<>? AND o.level='own' AND o.request->>'$.goalieCamera' IS NULL
       AND o.starts_at<? AND o.ends_at>?
       AND NOT (${unbought("o")} AND (o.state='cancelled' OR o.owner='auto'))
       ORDER BY open DESC,o.created DESC`,
      game.team_id,
      game.id,
      game.ends_at,
      game.starts_at,
    )
    .toArray();
  const found = reviews.find((r) => {
    // An upload names no recording: its game's rink says which ice it was.
    const ice = r.venue ? r : gameRecording(r.rink ?? "");
    return ice?.venue === here.venue && ice.surface === here.surface;
  });
  if (!found) return;
  return found.open && found.gameId ? { gameId: found.gameId } : {};
}

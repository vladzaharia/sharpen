import { playedWhileSuspended } from "./alerts";
import { onSuspensionChanged } from "./discipline";
import { cardPostId } from "./posts";
import { rosterAnswered } from "./roster";
import { settleSeats } from "./waitlist";

/**
 * A suspension written, edited or lifted changes who counts as In (design 18.7): the team's
 * cards show the new counts and an unpublished draft is built again without the suspended
 * player (or with the one just lifted). Runs inside the suspension's own transaction.
 */
onSuspensionChanged(playedWhileSuspended);
onSuspensionChanged((sql, change) => {
  const teams = new Set<string>();
  if (change.suspension.team_id) teams.add(change.suspension.team_id);
  if (change.before?.team_id) teams.add(change.before.team_id);
  // A game poll includes eligibility even for players without an answer or
  // a draft. A served game can also change which later game is covered.
  // A recount by itself can run on every attendance mark without changing
  // coverage. Its actual changes arrive as individual served-game events.
  if (change.kind !== "recounted" && change.kind !== "appeal")
    for (const teamId of teams)
      sql.exec(
        "UPDATE games SET gameday_revision = gameday_revision + 1 WHERE team_id = ? AND archived_at IS NULL AND kind IN ('game','playoff')",
        teamId,
      );
  if (change.kind === "served") return;
  const personId = change.suspension.person_id;
  // A recount has no time of its own: it follows a game write, so the games from now on are the ones it can change.
  const at =
    change.kind === "recounted"
      ? Math.floor(Date.now() / 1000)
      : (change.suspension.updated_at ?? change.suspension.created_at);
  const rosters =
    sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'rosters'").toArray()
      .length > 0;
  for (const teamId of teams) {
    const games = sql
      .exec<{ id: string; draft: number }>(
        `SELECT g.id,
                ${rosters ? "EXISTS (SELECT 1 FROM rosters r WHERE r.game_id = g.id AND r.paused = 0 AND r.state = 'draft')" : "0"} draft
           FROM games g
          WHERE g.team_id = ? AND g.kind IN ('game','playoff') AND g.status = 'scheduled'
            AND g.archived_at IS NULL AND g.starts_at > ?
            AND EXISTS (SELECT 1 FROM availability a WHERE a.game_id = g.id AND a.person_id = ?)`,
        teamId,
        at,
        personId,
      )
      .toArray();
    for (const game of games) {
      sql.exec(
        "UPDATE posts SET revision = revision + 1 WHERE id = ?",
        cardPostId(game.id),
      );
      // A suspended player gives up the seat to the first waiting. A lifted one takes it back, even over the maximum: nobody is removed.
      settleSeats(sql, game.id, at);
      if (game.draft) rosterAnswered(sql, game.id, personId, at);
    }
  }
});

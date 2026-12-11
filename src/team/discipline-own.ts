import { InputError } from "../errors";
import {
  appealOf,
  applyDisciplineAction,
  type DisciplineContext,
  type SuspensionRow,
  standing,
  todayIn,
} from "./discipline";
import { personCounts } from "./discipline-record";
import { servedCount } from "./standing";

/**
 * What a person sees about their own discipline (design 18.12, 12): the profile on the web and the line on the Discord
 * profile card both read this, so the two never differ. Nobody else's record comes through here.
 */

type Sql = Pick<SqlStorage, "exec">;

export type OwnSuspension = {
  id: string;
  version: number;
  teamName: string | null;
  /** Games still owed; null when the league has not ruled on a length. */
  left: number | null;
  appealDeadline: string | null;
  appealSentOn: string | null;
  /** Long enough to appeal. */
  appealable: boolean;
};
export type OwnDiscipline = {
  suspensions: OwnSuspension[];
  /** The next game a suspension covers. */
  next: {
    gameId: string;
    teamName: string;
    opponent: string;
    startsAt: number;
  } | null;
  threePenalty: number;
  majors: number;
};

/** The person's own discipline; null when there is nothing to show. */
export function ownDiscipline(
  sql: Sql,
  personId: string,
  now: number,
  zone: string,
): OwnDiscipline | null {
  const rows = sql
    .exec<SuspensionRow & { team_name: string | null }>(
      `SELECT s.*, t.name AS team_name FROM suspensions s LEFT JOIN teams t ON t.id = s.team_id
       WHERE s.person_id = ? AND s.state = 'active' ORDER BY s.on_date, s.created_at, s.id`,
      personId,
    )
    .toArray();
  const counts = personCounts(sql, personId, todayIn(now, zone).toString());
  if (!rows.length && !counts.threePenalty && !counts.majors) return null;
  const suspensions = rows.map((row) => {
    const served = servedCount(sql, row.id);
    const appeal = appealOf(sql, row);
    return {
      id: row.id,
      version: row.version,
      teamName: row.team_name,
      left: row.open_ended ? null : Math.max(0, (row.games ?? 0) - served),
      appealDeadline: appeal.deadline,
      appealSentOn: row.appeal_sent_on,
      appealable: appeal.appealable,
    };
  });
  const next = standing(sql, personId)
    .covered.flatMap((gameId) =>
      sql
        .exec<{
          id: string;
          opponent: string;
          starts_at: number;
          team_name: string;
        }>(
          "SELECT g.id, g.opponent, g.starts_at, t.name AS team_name FROM games g JOIN teams t ON t.id = g.team_id WHERE g.id = ?",
          gameId,
        )
        .toArray(),
    )
    .sort((a, b) => a.starts_at - b.starts_at)[0];
  return {
    suspensions,
    next: next
      ? {
          gameId: next.id,
          teamName: next.team_name,
          opponent: next.opponent,
          startsAt: next.starts_at,
        }
      : null,
    ...counts,
  };
}

/**
 * Records the appeal sent for the person's own suspension: the one write behind the Player app and Discord. Nobody
 * else's suspension comes through here, whatever else their access allows.
 */
export function recordOwnAppeal(
  ctx: DisciplineContext,
  id: string,
  expectedVersion: number,
) {
  const owner = ctx.sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM suspensions WHERE id = ?",
      id,
    )
    .toArray()[0]?.person_id;
  if (owner !== undefined && owner !== ctx.personId)
    throw new InputError(
      "Only the player, a Captain, an Alternate or a manager can record this.",
    );
  applyDisciplineAction(ctx, { action: "susp-appeal", id, expectedVersion });
}

import {
  gameIssues,
  type Issue,
  publishIssues,
  startSource,
} from "./eligibility";
import { readRoster } from "./roster";

type Sql = Pick<SqlStorage, "exec">;

const HOUR = 3600;

export type OpenGame = {
  id: string;
  team_id: string;
  status: string;
  starts_at: number;
};

/** The key of the open alert for a lineup issue; the Discord alert and the Game Day banner find the same row by it. */
export const LINEUP_KEY = "lineup:";
export const lineupAlertKey = (kind: string, personId: string) =>
  `${LINEUP_KEY}${kind}:${personId}`;

export type OpenEligibility = {
  /** The hard issues of a published lineup within 72 hours that name a player, with who is on its alert. */
  lineup: (Issue & { claimedBy: string | null })[];
  /** Eligible players In against the league's start minimum, within 48 hours of a posted card. */
  belowStart: {
    count: number;
    minimum: number;
    /** Who is on its alert, or null. */
    claimedBy: string | null;
    /** The citation of the rule that gave the minimum, or null when none is bound. */
    source: string | null;
  } | null;
};

/** Whether the game's card has been posted (the Captains' alerts wait for it). */
export function cardPosted(sql: Sql, gameId: string) {
  return (
    sql
      .exec<{ message_id: string | null }>(
        "SELECT message_id FROM posts WHERE id = ?",
        `game:${gameId}:card`,
      )
      .toArray()[0]?.message_id != null
  );
}

/** The name of the person on the game's open alert of this kind (and key), or null when none is claimed. */
function claimant(sql: Sql, game: OpenGame, kind: string, key?: string) {
  const rows = sql
    .exec<{ claimed_by: string | null; detail: string }>(
      "SELECT claimed_by, detail FROM ca_alerts WHERE team_id = ? AND game_id = ? AND kind = ? AND resolved_at IS NULL ORDER BY created_at DESC, id DESC",
      game.team_id,
      game.id,
      kind,
    )
    .toArray();
  const row = rows.find(
    (r) =>
      key === undefined ||
      (JSON.parse(r.detail) as { key?: string }).key === key,
  );
  if (!row?.claimed_by) return null;
  return (
    sql
      .exec<{ name: string }>(
        "SELECT name FROM people WHERE id = ?",
        row.claimed_by,
      )
      .toArray()[0]?.name ?? null
  );
}

/**
 * The eligibility alerts a game has open right now. The Discord alerts and the Game Day banners both read this, so
 * they show the same state (design 18.7): a hard issue of a published lineup within 72 hours, and too few eligible
 * players In within 48 hours of a posted card.
 */
export function openEligibility(
  sql: Sql,
  game: OpenGame,
  now: number,
): OpenEligibility {
  const live = game.status === "scheduled" && game.starts_at > now;
  const away = game.starts_at - now;
  const lineup =
    live && away <= 72 * HOUR && readRoster(sql, game.id)?.state === "published"
      ? publishIssues(sql, game.id)
          .filter((issue) => issue.hard && issue.personId)
          .map((issue) => ({
            ...issue,
            claimedBy: claimant(
              sql,
              game,
              "eligibility",
              lineupAlertKey(issue.kind, issue.personId as string),
            ),
          }))
      : [];
  const short =
    live && away <= 48 * HOUR && cardPosted(sql, game.id)
      ? (gameIssues(sql, game.id).find(
          (issue) => issue.kind === "below-start",
        ) as { count: number; minimum: number } | undefined)
      : undefined;
  return {
    lineup,
    belowStart: short
      ? {
          count: short.count,
          minimum: short.minimum,
          claimedBy: claimant(sql, game, "below-start"),
          source: startSource(sql, game.id),
        }
      : null,
  };
}

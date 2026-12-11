import {
  gameIssues,
  type Issue,
  publishIssues,
  startSource,
} from "./eligibility";
import { readRoster } from "./roster";

type Sql = Pick<SqlStorage, "exec">;

const HOUR = 3600;

export type OpenGame = { id: string; status: string; starts_at: number };

export type OpenEligibility = {
  /** The hard issues of a published lineup within 72 hours that name a player. */
  lineup: Issue[];
  /** Eligible players In against the league's start minimum, within 48 hours of a posted card. */
  belowStart: {
    count: number;
    minimum: number;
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
      ? publishIssues(sql, game.id).filter(
          (issue) => issue.hard && issue.personId,
        )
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
          source: startSource(sql, game.id),
        }
      : null,
  };
}

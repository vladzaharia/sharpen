import type { Core } from "../core/module";
import { InputError } from "../errors";
import type { CardGame } from "./card";
import { GAME_SQL } from "./card";
import { publishLineup } from "./manage-discord";
import { gameSeasonStarted } from "./posts";
import { ensureRoster, readRoster } from "./roster";
import { gameSettings } from "./settings";
import { lineupOptions } from "./smartmatch/method";

/** The author recorded for a lineup the team asked to publish by itself (D7). */
export const AUTO_PUBLISHER = "auto";

/** The games of a team that opted in, still unpublished and not started, with the time their lineup goes out. */
function due(core: Core, now: number) {
  const sql = core.storage.sql;
  return sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.status = 'scheduled' AND games.starts_at > ? AND EXISTS (SELECT 1 FROM posts WHERE posts.id = 'game:' || games.id || ':card')`,
      now,
    )
    .toArray()
    .flatMap((game) => {
      const minutes = gameSettings(sql, game.team_id).roster_publish_minutes;
      if (
        minutes === null ||
        !lineupOptions(sql, game.team_id).lineupEnabled ||
        !gameSeasonStarted(sql, game.id)
      )
        return [];
      if (readRoster(sql, game.id)?.state === "published") return [];
      return [{ game, at: game.starts_at - minutes * 60 }];
    });
}

/**
 * Automatic publish (D7, opt-in per team): at `roster_publish_minutes` before the game the draft goes out as if a
 * Captain pressed Publish Lineup, once. A published lineup is never published again by itself; an empty one waits
 * for the first player In. Returns how many went out.
 */
export function autoPublish(core: Core, now: number): number {
  let published = 0;
  for (const { game, at } of due(core, now)) {
    if (at > now) continue;
    published += core.storage.transactionSync(() => {
      try {
        const roster = ensureRoster(
          core.storage.sql,
          game.id,
          AUTO_PUBLISHER,
          now,
        );
        return publishLineup(
          core,
          game.id,
          AUTO_PUBLISHER,
          roster.revision,
          now,
          { automatic: true },
        ).changed
          ? 1
          : 0;
      } catch (error) {
        if (error instanceof InputError) return 0;
        throw error;
      }
    });
  }
  return published;
}

/** Epoch ms of the next automatic publish still to come. */
export function autoPublishWakes(core: Core, now: number): number[] {
  return due(core, now)
    .filter(({ at }) => at > now)
    .map(({ at }) => at * 1000);
}

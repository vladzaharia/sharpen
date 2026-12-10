import { freeSlots } from "../core/offers";
import { hollowSize } from "../emojis";
import { sessionConfig } from "../team/offer-store";
import type { PlayerCtx } from "./games";
import type { SharpeningOffer } from "./views";

/**
 * The viewer's open sharpening offers, soonest first, optionally for one game. An offer exists only because the answer
 * path (`answerWithOffer`) wrote it; this reads those rows and applies no rule of its own beyond "not yet run out".
 */
export function openOffers(ctx: PlayerCtx, gameId?: string): SharpeningOffer[] {
  const { sql, actorId, now } = ctx;
  const rows = sql
    .exec<{ session_id: string; game_id: string; expires_at: number }>(
      `SELECT session_id, game_id, expires_at FROM sharpen_offers
       WHERE user_id = ? AND outcome IS NULL AND expires_at > ?${gameId ? " AND game_id = ?" : ""}
       ORDER BY expires_at, session_id`,
      actorId,
      now,
      ...(gameId ? [gameId] : []),
    )
    .toArray();
  if (!rows.length) return [];
  const hollow =
    sql
      .exec<{ preferred_hollow: string | null }>(
        "SELECT preferred_hollow FROM profiles WHERE discord_id = ?",
        actorId,
      )
      .toArray()[0]?.preferred_hollow ?? null;
  return rows.flatMap((row) => {
    const config = sessionConfig(sql, row.session_id);
    if (!config || config.cancelled) return [];
    return [
      {
        sessionId: row.session_id,
        gameId: row.game_id,
        description: config.description,
        startsAt: config.startsAt,
        free: freeSlots(sql, config),
        hollow: hollow ? hollowSize(hollow) : null,
        expiresAt: row.expires_at,
      },
    ];
  });
}

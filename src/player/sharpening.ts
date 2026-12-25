import { matchupName } from "../copy";
import { freeSlots } from "../core/offers";
import { teamLogoPath } from "../core/team-logos";
import { hollowSize } from "../emojis";
import { bookable, HOLLOW_CATALOG, type HollowStock } from "../hollows";
import { phase, type SessionConfig } from "../model";
import { sessionListed } from "../session-listing";
import { reservationArrival, workOpen } from "../session-state";
import { opponentLogoPath } from "../team/card";
import { sessionConfig } from "../team/offer-store";
import type { PlayerCtx } from "./games";
import type {
  PlayerSharpening,
  SharpeningGame,
  SharpeningHistoryRow,
  SharpeningHollowRef,
  SharpeningOffer,
  SharpeningRequest,
  SharpeningReservation,
  SharpeningSession,
} from "./views";

/**
 * The viewer's open sharpening offers, soonest first, optionally for one game. An offer exists only because the answer
 * path (`answerWithOffer`) wrote it; this reads those rows and applies no rule of its own beyond "not yet run out".
 */
export function openOffers(ctx: PlayerCtx, gameId?: string): SharpeningOffer[] {
  if (ctx.teamOn === false) return [];
  const { sql, actorId, now } = ctx;
  const rows = sql
    .exec<{
      session_id: string;
      game_id: string;
      team_id: string;
      expires_at: number;
    }>(
      `SELECT o.session_id, o.team_id, o.game_id, o.expires_at FROM sharpen_offers o
       JOIN teams t ON t.id = o.team_id AND t.archived_at IS NULL
       JOIN games g ON g.id = o.game_id AND g.team_id = o.team_id AND g.archived_at IS NULL
       WHERE o.user_id = ? AND o.outcome IS NULL AND o.expires_at > ?${gameId ? " AND o.game_id = ?" : ""}
       ORDER BY o.expires_at, o.session_id`,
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
    if (!ctx.rank(row.team_id)) return [];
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
        hollowId: hollow,
        expiresAt: row.expires_at,
      },
    ];
  });
}

const ref = (id: string | null): SharpeningHollowRef | null =>
  id ? { id, label: hollowSize(id) } : null;

const slotSeconds = (config: SessionConfig) => (config.slotMinutes ?? 5) * 60;

/** The game a session is tied to for this player: the one their own offer for it names. */
function gameOfOffer(ctx: PlayerCtx, sessionId: string): SharpeningGame | null {
  if (ctx.teamOn === false) return null;
  const row = ctx.sql
    .exec<{
      id: string;
      team_id: string;
      team_name: string;
      opponent: string | null;
      kind: string;
      provider: string | null;
      league_ref: string | null;
      season_ref: string | null;
      opponent_ref: string | null;
      team_logo: string | null;
      opponent_team_logo: string | null;
      team_color: string;
      opponent_color: string | null;
      rink: string;
    }>(
      `SELECT games.id, games.team_id, teams.name AS team_name, games.opponent, games.kind, games.provider, games.league_ref,
              games.season_ref, games.opponent_ref, games.rink, teams.logo_emoji_id AS team_logo,
              teams.label_color AS team_color, opponents.label_color AS opponent_color,
              opponents.logo_emoji_id AS opponent_team_logo
       FROM sharpen_offers o JOIN games ON games.id = o.game_id JOIN teams ON teams.id = games.team_id
       LEFT JOIN teams opponents ON opponents.id = games.opponent_team_id
       WHERE o.session_id = ? AND o.user_id = ? AND teams.archived_at IS NULL
         AND games.archived_at IS NULL AND o.team_id = games.team_id
       ORDER BY o.shown_at DESC LIMIT 1`,
      sessionId,
      ctx.actorId,
    )
    .toArray()[0];
  if (!row || !ctx.rank(row.team_id)) return null;
  return {
    id: row.id,
    teamId: row.team_id,
    teamName: row.team_name,
    opponent: row.opponent || null,
    teamLogo: teamLogoPath(row.team_logo),
    teamColor: row.team_color,
    opponentColor: row.opponent_color,
    opponentLogo:
      teamLogoPath(row.opponent_team_logo) ?? opponentLogoPath(ctx.core, row),
    name: matchupName(row.team_name, {
      kind: row.kind,
      opponent: row.opponent ?? "",
    }),
    ...(row.rink.trim() ? { rink: row.rink.trim() } : {}),
  };
}

/**
 * Sharpening for the viewer: open sessions they may book, their own reservations, saved and current hollows, requests and
 * history. Their own rows only; a session lists its places, never who holds them.
 */
export function sharpeningView(ctx: PlayerCtx): PlayerSharpening {
  const { sql, actorId, now } = ctx;
  const roles = ctx.roles ?? [];
  const everyone = ctx.guildId ?? "";
  const profile = sql
    .exec<{
      preferred_hollow: string | null;
      current_hollow: string | null;
      registered_at: number | null;
    }>(
      "SELECT preferred_hollow, current_hollow, registered_at FROM profiles WHERE discord_id = ?",
      actorId,
    )
    .toArray()[0];
  const stock = sql.exec<HollowStock>("SELECT * FROM hollows").toArray();
  const mine = new Map(
    sql
      .exec<{
        session_id: string;
        slot: number;
        hollow_id: string;
        hollow_change: number;
        completed_at: number | null;
      }>(
        "SELECT session_id, slot, hollow_id, hollow_change, completed_at FROM reservations WHERE user_id = ?",
        actorId,
      )
      .toArray()
      .map((row) => [row.session_id, row]),
  );
  const booked = new Map(
    sql
      .exec<{ session_id: string; n: number }>(
        "SELECT session_id, COUNT(*) AS n FROM reservations GROUP BY session_id",
      )
      .toArray()
      .map((row) => [row.session_id, row.n]),
  );
  const configs = sql
    .exec<{ config: string }>(
      "SELECT config FROM sessions WHERE COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY json_extract(config, '$.startsAt'), id",
    )
    .toArray()
    .map((row) => JSON.parse(row.config) as SessionConfig);
  const posts = new Map(
    sql
      .exec<{ id: string; active: number; message_id: string | null }>(
        "SELECT id, active, message_id FROM posts",
      )
      .toArray()
      .map((row) => [row.id, row]),
  );
  const viewable = ctx.viewable ?? new Set<string>();
  const sessions: SharpeningSession[] = [];
  const reservations: SharpeningReservation[] = [];
  for (const config of configs) {
    const own = mine.get(config.id);
    const step = slotSeconds(config);
    if (own && !own.completed_at && workOpen(config, now)) {
      const rink = gameOfOffer(ctx, config.id)?.rink;
      reservations.push({
        ...(rink ? { rink } : {}),
        sessionId: config.id,
        description: config.description,
        startsAt: config.startsAt,
        slot: own.slot + 1,
        at: reservationArrival(config.startsAt, own, config.slotMinutes),
        hollowId: own.hollow_id,
        hollow: hollowSize(own.hollow_id),
        change: Boolean(own.hollow_change),
        canChange: phase(config, now) !== "closed",
        canCancel: now < (config.cancellationCloseAt ?? config.startsAt),
      });
    }
    if (config.startsAt <= now) continue;
    // Only what Discord's list shows: posted, active and in a channel the viewer can see.
    if (!sessionListed(posts.get(config.id), config.channelId, viewable))
      continue;
    // A session limited to a role is not the viewer's to book without it.
    if (
      !own &&
      config.bookingRoleId &&
      config.bookingRoleId !== everyone &&
      !roles.includes(config.bookingRoleId)
    )
      continue;
    const free = Math.max(0, config.capacity - (booked.get(config.id) ?? 0));
    const first =
      phase(config, now) === "priority" &&
      config.priorityRoleId &&
      config.priorityRoleId !== everyone &&
      !roles.includes(config.priorityRoleId);
    sessions.push({
      id: config.id,
      description: config.description,
      startsAt: config.startsAt,
      endsAt: config.startsAt + config.capacity * step,
      channelId: config.channelId,
      capacity: config.capacity,
      free,
      full: free === 0,
      closed: phase(config, now) === "closed",
      opensAt: first ? config.publicAt : null,
      mine: Boolean(own),
      game: gameOfOffer(ctx, config.id),
    });
  }
  const requests = sql
    .exec<{
      hollow_id: string;
      note: string;
      created_at: number;
    }>(
      "SELECT hollow_id, note, created_at FROM requests WHERE user_id = ? ORDER BY created_at DESC, hollow_id",
      actorId,
    )
    .toArray()
    .map(
      (row): SharpeningRequest => ({
        hollowId: row.hollow_id,
        hollow: hollowSize(row.hollow_id),
        note: row.note,
        // Stored in milliseconds, shown in seconds like every other time here.
        createdAt: Math.floor(row.created_at / 1000),
      }),
    );
  const history = sql
    .exec<{
      session_id: string;
      description: string;
      hollow_id: string;
      created_at: number;
      kind: string;
      cycles: number | null;
      pairs: number | null;
    }>(
      `SELECT events.session_id, events.hollow_id, events.created_at, events.kind,
       COALESCE(json_extract(sessions.config, '$.description'), 'Walk-in') AS description,
       usage_log.uses AS pairs, usage_log.cycles / NULLIF(2 * usage_log.uses, 0) AS cycles
       FROM events LEFT JOIN sessions ON sessions.id = events.session_id
       LEFT JOIN usage_log ON usage_log.id = 'booking:' || events.session_id || ':' || events.user_id
         OR usage_log.id = 'event:' || events.session_id || ':' || events.user_id OR usage_log.id = events.session_id
       WHERE events.user_id = ? AND events.kind IN ('completed', 'not-sharpened')
       ORDER BY events.created_at DESC, events.id DESC LIMIT 201`,
      actorId,
    )
    .toArray()
    .map(
      (row): SharpeningHistoryRow => ({
        sessionId: row.session_id,
        description: row.description,
        at: Math.floor(row.created_at / 1000),
        hollowId: row.hollow_id,
        hollow: hollowSize(row.hollow_id),
        outcome: row.kind === "completed" ? "sharpened" : "not-sharpened",
        ...(row.kind === "completed" && row.pairs && row.pairs > 1
          ? { pairs: row.pairs }
          : {}),
        passes:
          row.kind === "completed" && row.cycles
            ? Math.round(row.cycles)
            : null,
      }),
    );
  // By the signed-in person alone: no code and nobody else's sticker is read.
  const stickers = sql
    .exec<{ label: string }>(
      "SELECT label FROM skate_labels WHERE profile_id = ? AND revoked_at IS NULL ORDER BY created_at, code",
      actorId,
    )
    .toArray()
    .map(({ label }) => label);
  return {
    viewer: { discordId: actorId },
    registered: Boolean(profile?.registered_at),
    saved: ref(profile?.preferred_hollow ?? null),
    current: ref(profile?.current_hollow ?? null),
    hollows: HOLLOW_CATALOG.map((h) => ({
      id: h.id,
      label: hollowSize(h.id),
      available: stock.some((s) => s.id === h.id && bookable(s)),
    })),
    sessions,
    reservations,
    requests,
    history: history.slice(0, 200),
    stickers,
    ...(history.length > 200 ? { historyTruncated: true } : {}),
    timeZone: ctx.zone,
    now,
  };
}

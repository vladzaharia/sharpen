import { NO_THANKS } from "../copy";
import { enqueueNotice } from "../core/delivery";
import {
  endOffers,
  freeSlots,
  OFFER_SWEEP_KEY,
  OFFERS_LIVE,
  offerNoticeId,
  offersOn,
  outstandingOffers,
  withdrawSurplus,
} from "../core/offers";
import { escapeMarkdown, richMessage } from "../discord-layout";
import { hollowWords } from "../emojis";
import { phase, type SessionConfig } from "../model";
import type { Message } from "../protocol";
import { DEFAULT_SETTINGS, type Settings } from "../settings";
import {
  type Answer,
  type Answerer,
  type AnswerInput,
  type AnswerResult,
  answer,
  answerOf,
} from "./availability";
import { type CardGame, GAME_SQL } from "./card";
import { offerGameMessage } from "./dm-messages";
import { onGameMerged } from "./league/game-merged";
import {
  type OfferMember,
  offerCapacity,
  rankOffers,
  shareOffers,
} from "./offers";
import { gameSeasonStarted } from "./posts";
import { levelSends } from "./reminders";
import { publishedSpot, slotKind } from "./roster";
import { gameSettings } from "./settings";
import { localInstant, quietAdjust } from "./timing";

type Sql = Pick<SqlStorage, "exec">;
type Storage = DurableObjectStorage;

/** A confirmation offer ends one minute inside the 15-minute interaction token (design 8.10). */
export const CONFIRMATION_SECONDS = 14 * 60;
/** A DM offer lasts 12 hours, never past the booking cutoff. */
export const DM_SECONDS = 12 * 3600;
/** No offer DM goes out later than one hour before the booking cutoff. */
export const LAST_DM_SECONDS = 3600;
/** When the last sweep ran, epoch ms. */
const SWEPT_KEY = "offers-swept-at";
const SHARPEN_COLOR = 0x28a07c;

export type OfferRow = {
  session_id: string;
  user_id: string;
  team_id: string;
  game_id: string;
  score: number;
  via: "confirmation" | "dm";
  shown_at: number;
  expires_at: number;
  outcome: "reserved" | "declined" | "expired" | "withdrawn" | null;
  decided_at: number | null;
};

type Game = {
  id: string;
  team_id: string;
  starts_at: number;
  local_date: string;
  time_zone: string;
  status: string;
  archived_at: number | null;
};

type Context = {
  settings: Settings;
  everyone: string | undefined;
  guildId: string | undefined;
};

function context(storage: Storage): Context {
  const stored = storage.kv.get<Partial<Settings>>("settings") ?? {};
  const settings = {
    ...DEFAULT_SETTINGS,
    ...stored,
    team: { ...DEFAULT_SETTINGS.team, ...stored.team },
    sharpening: { ...DEFAULT_SETTINGS.sharpening, ...stored.sharpening },
  } as Settings;
  const guildId = storage.kv.get<string>("guild-id");
  return { settings, everyone: guildId, guildId };
}

const tableExists = (sql: Sql, name: string) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray()
    .length > 0;

export const cutoffOf = (config: SessionConfig) =>
  config.bookingCloseAt ?? config.startsAt;
const lastSlotEnd = (config: SessionConfig) =>
  config.startsAt + config.capacity * (config.slotMinutes ?? 5) * 60;

export function sessionConfig(sql: Sql, id: string): SessionConfig | undefined {
  const row = sql
    .exec<{ config: string }>("SELECT config FROM sessions WHERE id = ?", id)
    .toArray()[0];
  return row ? (JSON.parse(row.config) as SessionConfig) : undefined;
}

function openSessions(sql: Sql, now: number): SessionConfig[] {
  return sql
    .exec<{ config: string }>(
      "SELECT config FROM sessions WHERE json_extract(config, '$.startsAt') > ?",
      now,
    )
    .toArray()
    .map((row) => JSON.parse(row.config) as SessionConfig)
    .filter((config) => !config.cancelled && phase(config, now) !== "closed");
}

function upcomingGames(sql: Sql, now: number): Game[] {
  if (!tableExists(sql, "games")) return [];
  return sql
    .exec<Game>(
      `SELECT g.id, g.team_id, g.starts_at, g.local_date, g.time_zone, g.status, g.archived_at
       FROM games g JOIN teams t ON t.id = g.team_id
       WHERE g.status = 'scheduled' AND g.archived_at IS NULL AND t.archived_at IS NULL AND g.starts_at > ?
       ORDER BY g.starts_at, g.id`,
      now,
    )
    .toArray();
}

/**
 * The session for a game (design 8.10): the latest one whose last slot ends at
 * or before the game starts, not cancelled and open for booking now.
 */
export function targetSession(
  sessions: readonly SessionConfig[],
  game: Pick<Game, "starts_at">,
): SessionConfig | undefined {
  let best: SessionConfig | undefined;
  for (const config of sessions)
    if (
      lastSlotEnd(config) <= game.starts_at &&
      (!best ||
        config.startsAt > best.startsAt ||
        (config.startsAt === best.startsAt && config.id > best.id))
    )
      best = config;
  return best;
}

const offerCapacityOf = (sql: Sql, config: SessionConfig, extra: number) =>
  offerCapacity({
    freeSlots: freeSlots(sql, config),
    offerExtra: extra,
    outstanding: outstandingOffers(sql, config.id).length,
  });

/** Allowed to book the session now, as the reservation path checks it. */
function canBookNow(
  config: SessionConfig,
  roles: readonly string[],
  everyone: string | undefined,
  now: number,
) {
  const current = phase(config, now);
  if (current === "closed") return false;
  const holds = (role: string | null | undefined) =>
    !role || role === everyone || roles.includes(role);
  if (!holds(config.bookingRoleId)) return false;
  return current !== "priority" || holds(config.priorityRoleId);
}

type Candidate = {
  userId: string;
  personId: string;
  hasProfile: boolean;
  roles: string[];
  reminders: string;
  status: "in" | "out" | "maybe" | null;
  answeredAt: number | null;
};

/** Everyone on the team (a team role, or an answer for the game), with the facts the ranking needs. */
function candidates(sql: Sql, game: Game): Candidate[] {
  const roleIds = new Set(
    sql
      .exec<{ role_id: string }>(
        "SELECT role_id FROM team_roles WHERE team_id = ?",
        game.team_id,
      )
      .toArray()
      .map((row) => row.role_id),
  );
  const answers = new Map(
    sql
      .exec<{
        person_id: string;
        status: "in" | "out" | "maybe";
        set_at: number;
      }>(
        "SELECT person_id, status, set_at FROM availability WHERE game_id = ?",
        game.id,
      )
      .toArray()
      .map((row) => [row.person_id, row]),
  );
  const out = new Map<string, Candidate>();
  for (const row of sql
    .exec<{
      discord_id: string;
      person_id: string;
      registered_at: number | null;
      roles: string;
      reminders: string | null;
    }>(
      "SELECT discord_id, person_id, registered_at, roles, reminders FROM profiles WHERE person_id IS NOT NULL",
    )
    .toArray()) {
    const roles = JSON.parse(row.roles) as string[];
    const given = answers.get(row.person_id);
    if (!given && !roles.some((id) => roleIds.has(id))) continue;
    out.set(row.person_id, {
      userId: row.discord_id,
      personId: row.person_id,
      hasProfile: row.registered_at !== null,
      roles,
      reminders: row.reminders ?? "all",
      status: given?.status ?? null,
      answeredAt: given ? given.set_at * 1000 : null,
    });
  }
  // An In answer from someone without an account still shapes pIn.
  for (const [personId, given] of answers)
    if (!out.has(personId))
      out.set(personId, {
        userId: `person:${personId}`,
        personId,
        hasProfile: false,
        roles: [],
        reminders: "all",
        status: given.status,
        answeredAt: given.set_at * 1000,
      });
  return [...out.values()];
}

/** May receive an offer for the session and game, apart from the hold, which the ranking applies. */
function eligible(
  sql: Sql,
  ctx: Context,
  config: SessionConfig,
  gameId: string,
  member: Candidate,
  now: number,
) {
  if (!member.hasProfile) return false;
  if (!canBookNow(config, member.roles, ctx.everyone, now)) return false;
  const blocked = sql
    .exec(
      `SELECT 1 FROM usage_log WHERE id = ?
       UNION ALL SELECT 1 FROM reservations WHERE session_id = ? AND user_id = ?
       UNION ALL SELECT 1 FROM walkins WHERE session_id = ? AND user_id = ?
       UNION ALL SELECT 1 FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND (outcome IS NULL OR outcome <> 'withdrawn')
       UNION ALL SELECT 1 FROM sharpen_offers WHERE game_id = ? AND user_id = ? AND (outcome IS NULL OR outcome <> 'withdrawn')
       LIMIT 1`,
      `event:${config.id}:${member.userId}`,
      config.id,
      member.userId,
      config.id,
      member.userId,
      config.id,
      member.userId,
      gameId,
      member.userId,
    )
    .toArray();
  return blocked.length === 0;
}

function lastSharpens(sql: Sql) {
  return new Map(
    sql
      .exec<{ user_id: string; at: number }>(
        "SELECT user_id, MAX(created_at) AS at FROM events WHERE kind = 'completed' GROUP BY user_id",
      )
      .toArray()
      .map((row) => [row.user_id, row.at]),
  );
}

type Ranked = {
  game: Game;
  members: { userId: string; score: number; registered: boolean }[];
};

/**
 * A game's members in offer order. At the In answer the order counts members
 * who are In or have not answered; the sweep counts only In members whose
 * reminder level allows offer DMs.
 */
function rankGame(
  sql: Sql,
  ctx: Context,
  config: SessionConfig,
  game: Game,
  mode: "answer" | "sweep",
  last: Map<string, number>,
  now: number,
): Ranked {
  const members: OfferMember[] = candidates(sql, game).map((member) => ({
    userId: member.userId,
    lastSharpenAt: last.get(member.userId) ?? null,
    hasProfile: member.hasProfile,
    registered: member.status === "in",
    answeredAt: member.answeredAt,
    eligible:
      (mode === "answer"
        ? member.status === "in" || member.status === null
        : member.status === "in" && levelSends(member.reminders, "offer")) &&
      eligible(sql, ctx, config, game.id, member, now),
  }));
  return {
    game,
    members: rankOffers(members, now * 1000, {
      offerHoldDays: ctx.settings.sharpening.offerHoldDays,
      timeZone: ctx.settings.timeZone,
    }).map((r) => ({
      userId: r.userId,
      score: r.score,
      registered: r.registered,
    })),
  };
}

/** Each game's members in offer order, a member counted once, for the game that starts first. */
function shared(
  sql: Sql,
  ctx: Context,
  config: SessionConfig,
  ranked: Ranked[],
) {
  const capacity = offerCapacityOf(
    sql,
    config,
    ctx.settings.sharpening.offerExtra,
  );
  const shares = shareOffers(
    capacity,
    ranked.map((r) => ({
      teamId: r.game.id,
      startsAt: r.game.starts_at * 1000,
      // The share follows the registered members; the place counts those who have not answered too (8.10).
      members: r.members.filter((m) => m.registered),
    })),
  );
  const owner = new Map<string, string>();
  for (const r of [...ranked].sort(
    (a, b) =>
      a.game.starts_at - b.game.starts_at ||
      (a.game.id < b.game.id ? -1 : a.game.id > b.game.id ? 1 : 0),
  ))
    for (const m of r.members)
      if (!owner.has(m.userId)) owner.set(m.userId, r.game.id);
  return ranked.map((r) => ({
    game: r.game,
    share: shares.get(r.game.id) ?? 0,
    members: r.members.filter((m) => owner.get(m.userId) === r.game.id),
  }));
}

function writeOffer(sql: Sql, row: Omit<OfferRow, "outcome" | "decided_at">) {
  // A new offer replaces only a withdrawn row; every other row is final for the session.
  sql.exec(
    `INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (session_id, user_id) DO UPDATE SET
       team_id = excluded.team_id, game_id = excluded.game_id, score = excluded.score, via = excluded.via,
       shown_at = excluded.shown_at, expires_at = excluded.expires_at, outcome = NULL, decided_at = NULL
     WHERE sharpen_offers.outcome = 'withdrawn'`,
    row.session_id,
    row.user_id,
    row.team_id,
    row.game_id,
    row.score,
    row.via,
    row.shown_at,
    row.expires_at,
  );
}

function sessionGames(
  sql: Sql,
  sessions: SessionConfig[],
  now: number,
): Map<string, Game[]> {
  const bySession = new Map<string, Game[]>();
  for (const game of upcomingGames(sql, now)) {
    const target = targetSession(sessions, game);
    // An offer is a notice to a team: none before its season starts.
    if (!target || !gameSeasonStarted(sql, game.id)) continue;
    bySession.set(target.id, [...(bySession.get(target.id) ?? []), game]);
  }
  return bySession;
}

export type ShownOffer = {
  sessionId: string;
  expiresAt: number;
  freeSlots: number;
};

/** What a player is asked before giving up a published spot. */
export const DROP_OUT_ASKED = "Drop out of the lineup?";

/** The published spot a player would give up by answering `status` without having confirmed; null when nothing is asked. */
export function dropOutSpot(
  sql: Sql,
  gameId: string,
  personId: string,
  status: Answer,
  confirmed: boolean | undefined,
) {
  if (confirmed || status === "in") return null;
  if (answerOf(sql, gameId, personId)?.status !== "in") return null;
  const spot = publishedSpot(sql, gameId, personId);
  return spot && slotKind(spot.slot) !== "scratch" ? spot : null;
}

/**
 * The In path's one call (design 8.10): records the answer and, in the same
 * transaction, writes the confirmation offer or withdraws the member's offer.
 * Call it inside the interaction's or request's transactionSync. `offer` is set
 * when the private confirmation shows the offer.
 */
export function answerWithOffer(
  storage: Storage,
  who: Answerer,
  now: number,
  input: AnswerInput,
  live = OFFERS_LIVE,
): AnswerResult & { offer: ShownOffer | null } {
  const sql = storage.sql;
  const result = answer(sql, who, now, input);
  if (!live) return { ...result, offer: null };
  if (!result.changed) {
    // A repeated In shows the offer that is still outstanding.
    const outstanding =
      result.answer.status === "in" && !result.forOther
        ? sql
            .exec<{ session_id: string; expires_at: number }>(
              `SELECT o.session_id, o.expires_at FROM sharpen_offers o JOIN profiles p ON p.discord_id = o.user_id
               WHERE o.game_id = ? AND p.person_id = ? AND o.outcome IS NULL AND o.via = 'confirmation' AND o.expires_at > ?`,
              input.gameId,
              result.answer.person_id,
              now,
            )
            .toArray()[0]
        : undefined;
    const config = outstanding && sessionConfig(sql, outstanding.session_id);
    return {
      ...result,
      offer:
        outstanding && config
          ? {
              sessionId: outstanding.session_id,
              expiresAt: outstanding.expires_at,
              freeSlots: freeSlots(sql, config),
            }
          : null,
    };
  }
  const ctx = context(storage);
  const personId = result.answer.person_id;
  const userId = sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_id;
  if (!userId) return { ...result, offer: null };
  if (result.answer.status !== "in") {
    const open = sql
      .exec<{ session_id: string; user_id: string }>(
        "SELECT session_id, user_id FROM sharpen_offers WHERE game_id = ? AND user_id = ? AND outcome IS NULL",
        input.gameId,
        userId,
      )
      .toArray();
    if (open.length) {
      endOffers(sql, open, "withdrawn", now);
      storage.kv.put(OFFER_SWEEP_KEY, Date.now());
    }
    return { ...result, offer: null };
  }
  if (result.forOther || !offersOn(storage)) return { ...result, offer: null };
  // The answer is the feature; a failing offer step rolls back only itself and the next tick reconciles.
  try {
    return {
      ...result,
      offer: storage.transactionSync(() =>
        offerAtAnswer(sql, ctx, input.gameId, userId, now),
      ),
    };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "offer_step_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return { ...result, offer: null };
  }
}

function offerAtAnswer(
  sql: Sql,
  ctx: Context,
  gameId: string,
  userId: string,
  now: number,
): ShownOffer | null {
  const sessions = openSessions(sql, now);
  const bySession = sessionGames(sql, sessions, now);
  const config = sessions.find((s) =>
    bySession.get(s.id)?.some((g) => g.id === gameId),
  );
  if (!config) return null;
  const last = lastSharpens(sql);
  const ranked = (bySession.get(config.id) ?? []).map((game) =>
    rankGame(sql, ctx, config, game, "answer", last, now),
  );
  const mine = shared(sql, ctx, config, ranked).find(
    (r) => r.game.id === gameId,
  );
  if (!mine) return null;
  const place = mine.members.findIndex((m) => m.userId === userId);
  if (place === -1 || place >= mine.share) return null;
  const expiresAt = Math.min(now + CONFIRMATION_SECONDS, cutoffOf(config));
  writeOffer(sql, {
    session_id: config.id,
    user_id: userId,
    team_id: mine.game.team_id,
    game_id: gameId,
    score: mine.members[place]?.score ?? 0,
    via: "confirmation",
    shown_at: now,
    expires_at: expiresAt,
  });
  return { sessionId: config.id, expiresAt, freeSlots: freeSlots(sql, config) };
}

/** No Thanks: the offer is declined and its capacity goes to the next sweep. */
export function declineOffer(
  storage: Storage,
  sessionId: string,
  userId: string,
  now: number,
): boolean {
  const open = storage.sql
    .exec<{ session_id: string; user_id: string }>(
      "SELECT session_id, user_id FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
      sessionId,
      userId,
    )
    .toArray();
  if (!open.length) return false;
  endOffers(storage.sql, open, "declined", now);
  storage.kv.put(OFFER_SWEEP_KEY, Date.now());
  return true;
}

/** Whether an offer is still outstanding, for a pressed offer control ("Offer ended" otherwise). */
export const offerOpen = (sql: Sql, sessionId: string, userId: string) =>
  sql
    .exec(
      "SELECT 1 FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
      sessionId,
      userId,
    )
    .toArray().length > 0;

/** The instant quiet hours end, or `now` outside them. */
const quietEnd = (ctx: Context, now: number) =>
  quietAdjust(
    now,
    undefined,
    ctx.settings.timeZone,
    ctx.settings.team.quietStart,
    ctx.settings.team.quietEnd,
  );

/** The offer DM (8.10); T38c gives it its game container. */
export function offerMessage(
  ctx: { guildId: string | undefined },
  config: SessionConfig,
  free: number,
  hollow: string | null,
  game?: Message | null,
): Message {
  // Without a server the ids are the server forms: Reserve Slot opens the hollow modal, No Thanks is a team control.
  const control = (action: string) =>
    ctx.guildId
      ? `tm:dm:${ctx.guildId}:${config.id}:${action}`
      : action === "reserve"
        ? `sharpen:reserve:${config.id}`
        : `tm:offer:${config.id}:${action}`;
  const offer = richMessage(
    "Sharpen before the game?",
    [
      `**${escapeMarkdown(config.description)}** · <t:${config.startsAt}:F> · <t:${config.startsAt}:R>`,
      `Hollow · ${hollow ? hollowWords(hollow) : "not saved"}`,
      `${free} ${free === 1 ? "slot" : "slots"} left`,
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "Reserve slot",
            custom_id: control("reserve"),
          },
          {
            type: 2,
            style: 2,
            label: NO_THANKS,
            custom_id: control("no-thanks"),
          },
        ],
      },
    ],
    [],
    SHARPEN_COLOR,
  );
  // A DM names the game it is for in a container above the offer.
  return game
    ? {
        ...offer,
        components: [...(game.components ?? []), ...(offer.components ?? [])],
      }
    : offer;
}

/** The game container of an offer DM: the game's name and time with its card. */
function gameContainer(
  sql: Sql,
  guildId: string | undefined,
  gameId: string,
): Message | null {
  if (!guildId || !tableExists(sql, "games")) return null;
  const game = sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId)
    .toArray()[0];
  if (!game) return null;
  const post = sql
    .exec<{ channel_id: string; message_id: string }>(
      "SELECT channel_id, message_id FROM posts WHERE id = ? AND message_id IS NOT NULL",
      `game:${gameId}:card`,
    )
    .toArray()[0];
  return offerGameMessage(
    game,
    post
      ? `https://discord.com/channels/${guildId}/${post.channel_id}/${post.message_id}`
      : undefined,
  );
}

/** The offer container for one member, in the server's form or (with a guild id) the DM's; null when the session is gone. */
export function offerFor(
  sql: Sql,
  guildId: string | undefined,
  sessionId: string,
  userId: string,
): Message | null {
  const config = sessionConfig(sql, sessionId);
  if (!config) return null;
  const hollow =
    sql
      .exec<{ preferred_hollow: string | null }>(
        "SELECT preferred_hollow FROM profiles WHERE discord_id = ?",
        userId,
      )
      .toArray()[0]?.preferred_hollow ?? null;
  return offerMessage({ guildId }, config, freeSlots(sql, config), hollow);
}

/** Where an offer was shown in a direct message, so its end can edit it. */
export function recordOfferMessage(
  sql: Sql,
  sessionId: string,
  userId: string,
  channelId: string,
  messageId: string,
) {
  sql.exec(
    `INSERT INTO offer_messages (session_id, user_id, channel_id, message_id) VALUES (?, ?, ?, ?)
     ON CONFLICT(session_id, user_id) DO UPDATE SET channel_id = excluded.channel_id, message_id = excluded.message_id, edited_at = NULL, attempts = 0`,
    sessionId,
    userId,
    channelId,
    messageId,
  );
}

/** An ephemeral token lives 15 minutes; its offer container is edited away at 13, before it dies and outside the tick's clamp. */
export const TOKEN_EDIT_SECONDS = 13 * 60;

/** The token of the private confirmation that shows a member's offer, so the offer can be edited out of it. */
export function recordOfferToken(
  sql: Sql,
  sessionId: string,
  userId: string,
  applicationId: string,
  token: string,
  now: number,
) {
  sql.exec(
    `INSERT INTO offer_tokens (session_id, user_id, application_id, token, issued_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(session_id, user_id) DO UPDATE SET application_id = excluded.application_id, token = excluded.token, issued_at = excluded.issued_at, attempts = 0, edited_at = NULL`,
    sessionId,
    userId,
    applicationId,
    token,
    now,
  );
}

export type PendingTokenEdit = {
  session_id: string;
  user_id: string;
  application_id: string;
  token: string;
  outcome: string | null;
  attempts: number;
};
/** Private confirmations whose offer ended, or whose token is nearly out, and that were not edited yet. */
export function pendingTokenEdits(
  sql: Sql,
  now: number,
  limit: number,
): PendingTokenEdit[] {
  return sql
    .exec<PendingTokenEdit>(
      `SELECT t.session_id, t.user_id, t.application_id, t.token, o.outcome, t.attempts
       FROM offer_tokens t JOIN sharpen_offers o ON o.session_id = t.session_id AND o.user_id = t.user_id
       WHERE t.edited_at IS NULL AND (o.outcome IS NOT NULL OR t.issued_at + ? <= ?)
       ORDER BY t.issued_at LIMIT ?`,
      TOKEN_EDIT_SECONDS,
      now,
      limit,
    )
    .toArray();
}

/** A confirmation offer that the member pressed In for in a DM: the DM is its delivery. */
export function offerShownInDm(
  storage: Storage,
  sessionId: string,
  userId: string,
  now: number,
) {
  const config = sessionConfig(storage.sql, sessionId);
  if (!config) return;
  storage.sql.exec(
    "UPDATE sharpen_offers SET via = 'dm', shown_at = ?, expires_at = ? WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
    now,
    Math.min(now + DM_SECONDS, cutoffOf(config)),
    sessionId,
    userId,
  );
  storage.sql.exec(
    "DELETE FROM notices WHERE id = ?",
    offerNoticeId(sessionId, userId),
  );
}

function queueDm(
  storage: Storage,
  ctx: Context,
  config: SessionConfig,
  userId: string,
  at: number,
  gameId: string,
) {
  const hollow =
    storage.sql
      .exec<{ preferred_hollow: string | null }>(
        "SELECT preferred_hollow FROM profiles WHERE discord_id = ?",
        userId,
      )
      .toArray()[0]?.preferred_hollow ?? null;
  enqueueNotice(storage, {
    id: offerNoticeId(config.id, userId),
    userId,
    ring: "dm.offer",
    startsAt: null,
    module: "team",
    replace: true,
    at: at * 1000,
    message: offerMessage(
      ctx,
      config,
      freeSlots(storage.sql, config),
      hollow,
      gameContainer(storage.sql, ctx.guildId, gameId),
    ),
  });
}

/**
 * The redeploy and game checks (15.7), before any sweep: offers of a passed,
 * closed or cancelled session end; members who reserved meanwhile are
 * `reserved`; offers of a game that is gone, not scheduled, or moved before the
 * session's last slot are withdrawn; then surplus is withdrawn. Returns whether
 * capacity was released.
 */
function reconcile(storage: Storage, ctx: Context, now: number): boolean {
  const sql = storage.sql;
  let released = false;
  const rows = sql
    .exec<OfferRow>("SELECT * FROM sharpen_offers WHERE outcome IS NULL")
    .toArray();
  const games = tableExists(sql, "games");
  const sessions = new Map<string, SessionConfig | undefined>();
  for (const row of rows) {
    if (!sessions.has(row.session_id))
      sessions.set(row.session_id, sessionConfig(sql, row.session_id));
    const config = sessions.get(row.session_id);
    if (!config || config.cancelled) {
      endOffers(sql, [row], "withdrawn", now);
      released = true;
      continue;
    }
    if (
      sql
        .exec(
          "SELECT 1 FROM reservations WHERE session_id = ? AND user_id = ?",
          row.session_id,
          row.user_id,
        )
        .toArray().length
    ) {
      endOffers(sql, [row], "reserved", now);
      continue;
    }
    if (phase(config, now) === "closed") {
      endOffers(sql, [row], "expired", now);
      continue;
    }
    // Waiting as a Walk-in: his skates are at the bench, so the place goes to the next in line.
    if (
      sql
        .exec(
          "SELECT 1 FROM walkins WHERE session_id = ? AND user_id = ?",
          row.session_id,
          row.user_id,
        )
        .toArray().length
    ) {
      endOffers(sql, [row], "withdrawn", now);
      released = true;
      continue;
    }
    const game = games
      ? sql
          .exec<Game>(
            "SELECT id, team_id, starts_at, local_date, time_zone, status, archived_at FROM games WHERE id = ?",
            row.game_id,
          )
          .toArray()[0]
      : undefined;
    if (
      games &&
      (game?.status !== "scheduled" ||
        game.archived_at ||
        lastSlotEnd(config) > game.starts_at)
    ) {
      endOffers(sql, [row], "withdrawn", now);
      released = true;
    }
  }
  for (const config of sessions.values())
    if (config && !config.cancelled)
      withdrawSurplus(sql, config, ctx.settings.sharpening.offerExtra, now);
  return released;
}

/**
 * Due offers (8.10): a confirmation offer at 14 minutes becomes a DM offer
 * while the member is still In, eligible, has room and allows offer DMs, and
 * otherwise expires; a DM offer at its expiry expires. Returns whether
 * capacity was released.
 */
function expireDue(storage: Storage, ctx: Context, now: number): boolean {
  const sql = storage.sql;
  let released = false;
  for (const row of sql
    .exec<OfferRow>(
      "SELECT * FROM sharpen_offers WHERE outcome IS NULL AND expires_at <= ? ORDER BY expires_at, user_id",
      now,
    )
    .toArray()) {
    const config = sessionConfig(sql, row.session_id);
    if (
      row.via === "dm" ||
      !config ||
      !converts(storage, ctx, config, row, now)
    ) {
      endOffers(sql, [row], "expired", now);
      released = true;
    }
  }
  return released;
}

function converts(
  storage: Storage,
  ctx: Context,
  config: SessionConfig,
  row: OfferRow,
  now: number,
): boolean {
  const sql = storage.sql;
  const member = sql
    .exec<{
      person_id: string;
      roles: string;
      reminders: string | null;
    }>(
      "SELECT person_id, roles, reminders FROM profiles WHERE discord_id = ?",
      row.user_id,
    )
    .toArray()[0];
  if (!member || !levelSends(member.reminders, "offer")) return false;
  if (!gameSeasonStarted(sql, row.game_id)) return false;
  if (!tableExists(sql, "availability")) return false;
  const status = sql
    .exec<{ status: string }>(
      "SELECT status FROM availability WHERE game_id = ? AND person_id = ?",
      row.game_id,
      member.person_id,
    )
    .toArray()[0]?.status;
  if (status !== "in") return false;
  if (!canBookNow(config, JSON.parse(member.roles), ctx.everyone, now))
    return false;
  if (
    sql
      .exec(
        "SELECT 1 FROM usage_log WHERE id = ? UNION ALL SELECT 1 FROM reservations WHERE session_id = ? AND user_id = ? UNION ALL SELECT 1 FROM walkins WHERE session_id = ? AND user_id = ?",
        `event:${config.id}:${row.user_id}`,
        config.id,
        row.user_id,
        config.id,
        row.user_id,
      )
      .toArray().length
  )
    return false;
  // Room: this offer still fits within free slots + offerExtra.
  if (
    outstandingOffers(sql, config.id).length >
    freeSlots(sql, config) + ctx.settings.sharpening.offerExtra
  )
    return false;
  const due = quietEnd(ctx, now);
  const cutoff = cutoffOf(config);
  if (due > cutoff - LAST_DM_SECONDS) return false;
  sql.exec(
    "UPDATE sharpen_offers SET via = 'dm', shown_at = ?, expires_at = ? WHERE session_id = ? AND user_id = ?",
    due,
    Math.min(due + DM_SECONDS, cutoff),
    row.session_id,
    row.user_id,
  );
  queueDm(storage, ctx, config, row.user_id, due, row.game_id);
  return true;
}

/** When the sweep for a game may first run: offerSweepHours before the session, or the game-day DM time if earlier. */
function sweepOpens(
  sql: Sql,
  ctx: Context,
  config: SessionConfig,
  game: Game,
): number[] {
  const times = [
    config.startsAt - ctx.settings.sharpening.offerSweepHours * 3600,
  ];
  const day = gameDayAt(sql, game);
  if (day !== null) times.push(day);
  return times;
}

/** The game-day DM time (8.4): 12:00 on the game's date, or 3 hours before. */
function gameDayAt(sql: Sql, game: Game): number | null {
  let setting: string;
  try {
    setting = gameSettings(sql, game.team_id).gameday;
  } catch {
    return null;
  }
  if (setting === "3h") return game.starts_at - 3 * 3600;
  if (setting !== "noon") return null;
  try {
    const noon = localInstant(game.local_date, "12:00", game.time_zone);
    return noon < game.starts_at ? noon : null;
  } catch {
    return null;
  }
}

/**
 * The sweep (8.10): for every session that is a game's target and whose sweep
 * has opened, free capacity goes to the highest-scoring In eligible members
 * without an offer, as DM notices. Not in quiet hours, and not later than one
 * hour before the booking cutoff.
 */
function sweep(storage: Storage, ctx: Context, now: number) {
  const sql = storage.sql;
  const sessions = openSessions(sql, now);
  const bySession = sessionGames(sql, sessions, now);
  const last = lastSharpens(sql);
  for (const config of sessions) {
    const cutoff = cutoffOf(config);
    if (now > cutoff - LAST_DM_SECONDS) continue;
    const games = (bySession.get(config.id) ?? []).filter((game) =>
      sweepOpens(sql, ctx, config, game).some((t) => t <= now),
    );
    if (!games.length) continue;
    if (offerCapacityOf(sql, config, ctx.settings.sharpening.offerExtra) === 0)
      continue;
    const ranked = games.map((game) =>
      rankGame(sql, ctx, config, game, "sweep", last, now),
    );
    for (const team of shared(sql, ctx, config, ranked))
      for (const member of team.members.slice(0, team.share)) {
        writeOffer(sql, {
          session_id: config.id,
          user_id: member.userId,
          team_id: team.game.team_id,
          game_id: team.game.id,
          score: member.score,
          via: "dm",
          shown_at: now,
          expires_at: Math.min(now + DM_SECONDS, cutoff),
        });
        queueDm(storage, ctx, config, member.userId, now, team.game.id);
      }
  }
}

/** The moments a sweep is due (8.10), epoch seconds: each game's sweep opening and game-day DM time. */
function sweepMoments(sql: Sql, ctx: Context, now: number): number[] {
  const sessions = openSessions(sql, now);
  const times: number[] = [];
  for (const [sessionId, games] of sessionGames(sql, sessions, now)) {
    const config = sessions.find((s) => s.id === sessionId);
    if (!config) continue;
    for (const game of games)
      for (const t of sweepOpens(sql, ctx, config, game))
        if (t < cutoffOf(config) - LAST_DM_SECONDS) times.push(t);
  }
  return times;
}

/**
 * The offer steps of the team tick: reconcile, expiry and conversion, then the
 * sweep when one is due and quiet hours allow. Each step runs in one
 * transaction. Only while teams are on.
 */
export function offerTick(
  storage: Storage,
  nowMs = Date.now(),
  live = OFFERS_LIVE,
) {
  const ctx = context(storage);
  if (!live || !offersOn(storage)) return;
  const now = Math.floor(nowMs / 1000);
  storage.transactionSync(() => {
    const reconciled = reconcile(storage, ctx, now);
    const expired = expireDue(storage, ctx, now);
    if (reconciled || expired) storage.kv.put(OFFER_SWEEP_KEY, nowMs);
  });
  const swept = storage.kv.get<number>(SWEPT_KEY);
  if (swept === undefined) {
    // The first tick with offers marks the start; earlier moments are not replayed.
    storage.kv.put(SWEPT_KEY, nowMs);
    return;
  }
  const pending =
    storage.kv.get<number>(OFFER_SWEEP_KEY) !== undefined ||
    releasedSince(storage.sql, swept);
  const moment = sweepMoments(storage.sql, ctx, now).some(
    (t) => t * 1000 > swept && t <= now,
  );
  if (!pending && !moment) return;
  if (quietEnd(ctx, now) > now) {
    // Held for quiet end, when the sweep gives capacity to whoever ranks highest then.
    storage.kv.put(OFFER_SWEEP_KEY, nowMs);
    return;
  }
  storage.transactionSync(() => {
    sweep(storage, ctx, now);
    storage.kv.delete(OFFER_SWEEP_KEY);
    storage.kv.put(SWEPT_KEY, nowMs);
  });
}

/** Capacity released by a path with only `sql` (a game cancelled, moved or deleted) since the last sweep. */
const releasedSince = (sql: Sql, sweptMs: number) =>
  sql
    .exec(
      "SELECT 1 FROM sharpen_offers WHERE outcome IN ('withdrawn','declined','expired') AND decided_at >= ? LIMIT 1",
      Math.floor(sweptMs / 1000),
    )
    .toArray().length > 0;

/** When the team tick next has offer work, epoch ms. */
export function offerWakes(
  storage: Storage,
  nowMs = Date.now(),
  live = OFFERS_LIVE,
): number[] {
  const ctx = context(storage);
  if (!live || !offersOn(storage)) return [];
  const now = Math.floor(nowMs / 1000);
  const times: number[] = [];
  if (pendingEdits(storage.sql, 1).length) times.push(nowMs);
  const token = storage.sql
    .exec<{ at: number | null }>(
      "SELECT MIN(issued_at) AS at FROM offer_tokens WHERE edited_at IS NULL",
    )
    .one().at;
  if (token !== null)
    times.push(Math.max(nowMs, (token + TOKEN_EDIT_SECONDS) * 1000));
  if (pendingTokenEdits(storage.sql, now, 1).length) times.push(nowMs);
  const next = storage.sql
    .exec<{ at: number | null }>(
      "SELECT MIN(expires_at) AS at FROM sharpen_offers WHERE outcome IS NULL",
    )
    .one().at;
  if (next !== null) times.push(Math.max(nowMs, next * 1000));
  const end = quietEnd(ctx, now);
  const swept = storage.kv.get<number>(SWEPT_KEY);
  if (
    storage.kv.get<number>(OFFER_SWEEP_KEY) !== undefined ||
    (swept !== undefined && releasedSince(storage.sql, swept))
  )
    times.push(end > now ? end * 1000 : nowMs);
  for (const t of sweepMoments(storage.sql, ctx, now))
    if (t > now) times.push(Math.max(t, quietEnd(ctx, t)) * 1000);
  return times;
}

/**
 * Before an offer notice is sent: false drops it. An offer no longer
 * outstanding is not sent; one due in quiet hours waits for their end; one that
 * would go out later than an hour before the cutoff expires unsent.
 */
export function offerNoticeReady(
  storage: Storage,
  noticeId: string,
  nowMs = Date.now(),
): "send" | "drop" | "wait" {
  const match = /^offer:([^:]+):(.+)$/.exec(noticeId);
  if (!match) return "send";
  // Held while offers are off (settings design 2.3); the cutoff below drops it once it is too late.
  if (!offersOn(storage)) return "wait";
  const [, sessionId = "", userId = ""] = match;
  const sql = storage.sql;
  const row = sql
    .exec<OfferRow>(
      "SELECT * FROM sharpen_offers WHERE session_id = ? AND user_id = ?",
      sessionId,
      userId,
    )
    .toArray()[0];
  // Not an offer this store wrote: delivered like any other notice.
  if (!row) return "send";
  const config = sessionConfig(sql, sessionId);
  if (row.outcome !== null || row.via !== "dm" || !config) return "drop";
  if (!gameSeasonStarted(sql, row.game_id)) return "drop";
  const ctx = context(storage);
  const now = Math.floor(nowMs / 1000);
  // The level may have changed since the offer was queued: it ends, and the sweep passes the spot on.
  const level = sql
    .exec<{ reminders: string | null }>(
      "SELECT reminders FROM profiles WHERE discord_id = ?",
      userId,
    )
    .toArray()[0]?.reminders;
  if (!levelSends(level, "offer")) {
    endOffers(sql, [row], "expired", now);
    storage.kv.put(OFFER_SWEEP_KEY, nowMs);
    return "drop";
  }
  const due = quietEnd(ctx, now);
  if (due > cutoffOf(config) - LAST_DM_SECONDS) {
    endOffers(sql, [row], "expired", now);
    storage.kv.put(OFFER_SWEEP_KEY, nowMs);
    return "drop";
  }
  if (due > now) {
    sql.exec(
      "UPDATE notices SET next_attempt = ? WHERE id = ?",
      due * 1000,
      noticeId,
    );
    return "wait";
  }
  return "send";
}

const GAME_DAY_NOTICE = /^game:([^:]+):gameday:(?:\d+:)?(.+)$/;

/** The game-day DM notice a member has waiting for the game their offer is for. */
function gameDayNoticeOf(sql: Sql, row: OfferRow, nowMs: number) {
  // The id is `game:<game>:gameday:<start>:<user>`; a LIKE pattern this long is too complex for SQLite.
  const head = `game:${row.game_id}:gameday:`;
  const tail = `:${row.user_id}`;
  return sql
    .exec<{ id: string }>(
      "SELECT id FROM notices WHERE substr(id, 1, ?) = ? AND substr(id, -?) = ? AND next_attempt <= ?",
      head.length,
      head,
      tail.length,
      tail,
      nowMs,
    )
    .toArray()[0]?.id;
}

/** Whether an offer DM goes in the member's game-day DM instead of a message of its own (8.10): both are due together. */
export function ridesGameDay(
  storage: Storage,
  noticeId: string,
  nowMs = Date.now(),
): boolean {
  const match = /^offer:([^:]+):(.+)$/.exec(noticeId);
  if (!match) return false;
  const row = storage.sql
    .exec<OfferRow>(
      "SELECT * FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL AND via = 'dm'",
      match[1],
      match[2],
    )
    .toArray()[0];
  return !!row && gameDayNoticeOf(storage.sql, row, nowMs) !== undefined;
}

/**
 * The game-day DM of a member with an offer waiting for the same game carries
 * the offer as its second container (8.10). Returns the message with the offer
 * and the offer's notice, which is delivered with it; undefined when the offer
 * is not ready, so the DM goes alone.
 */
export function gameDayWithOffer(
  storage: Storage,
  noticeId: string,
  message: string,
  nowMs = Date.now(),
): { message: string; offerNotice: string } | undefined {
  const match = GAME_DAY_NOTICE.exec(noticeId);
  if (!match) return undefined;
  const sql = storage.sql;
  const [, gameId = "", userId = ""] = match;
  const row = sql
    .exec<OfferRow>(
      "SELECT * FROM sharpen_offers WHERE game_id = ? AND user_id = ? AND outcome IS NULL AND via = 'dm'",
      gameId,
      userId,
    )
    .toArray()[0];
  if (!row) return undefined;
  const offerNotice = offerNoticeId(row.session_id, userId);
  if (
    !sql.exec("SELECT 1 FROM notices WHERE id = ?", offerNotice).toArray()
      .length ||
    offerNoticeReady(storage, offerNotice, nowMs) !== "send"
  )
    return undefined;
  const offer = offerFor(sql, context(storage).guildId, row.session_id, userId);
  if (!offer) return undefined;
  const dm = JSON.parse(message) as Message;
  return {
    message: JSON.stringify({
      ...dm,
      components: [...(dm.components ?? []), ...(offer.components ?? [])],
    }),
    offerNotice,
  };
}

/** The nonce generation of an offer DM: a re-offer after a withdrawal is a new message, a retry of the same offer is not. */
export function offerGeneration(storage: Storage, noticeId: string) {
  const match = /^offer:([^:]+):(.+)$/.exec(noticeId);
  if (!match) return 0;
  return (
    storage.sql
      .exec<{ shown_at: number }>(
        "SELECT shown_at FROM sharpen_offers WHERE session_id = ? AND user_id = ?",
        match[1],
        match[2],
      )
      .toArray()[0]?.shown_at ?? 0
  );
}

/** After an offer DM is delivered: shown_at is the delivery time and expiry counts from it. */
export function offerDelivered(
  storage: Storage,
  noticeId: string,
  nowMs = Date.now(),
  sent?: { id?: string; channel_id?: string } | null,
) {
  const match = /^offer:([^:]+):(.+)$/.exec(noticeId);
  if (!match) return;
  if (sent?.id && sent.channel_id)
    recordOfferMessage(
      storage.sql,
      match[1] ?? "",
      match[2] ?? "",
      sent.channel_id,
      sent.id,
    );
  const config = sessionConfig(storage.sql, match[1] ?? "");
  if (!config) return;
  const now = Math.floor(nowMs / 1000);
  storage.sql.exec(
    "UPDATE sharpen_offers SET shown_at = ?, expires_at = ? WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
    now,
    Math.min(now + DM_SECONDS, cutoffOf(config)),
    match[1],
    match[2],
  );
}

/** An offer DM that cannot be delivered ends, and its capacity goes to the next sweep. */
export function offerUndelivered(
  storage: Storage,
  noticeId: string,
  nowMs = Date.now(),
) {
  const match = /^offer:([^:]+):(.+)$/.exec(noticeId);
  if (!match) return;
  const open = storage.sql
    .exec<{ session_id: string; user_id: string }>(
      "SELECT session_id, user_id FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome IS NULL",
      match[1],
      match[2],
    )
    .toArray();
  if (!open.length) return;
  endOffers(storage.sql, open, "expired", Math.floor(nowMs / 1000));
  storage.kv.put(OFFER_SWEEP_KEY, nowMs);
}

/** A session edited so its last slot ends after a game starts withdraws that game's offers for it. Runs in the caller's transaction. */
export function withdrawMisfitOffers(
  sql: Sql,
  config: SessionConfig,
  now = Math.floor(Date.now() / 1000),
) {
  if (!tableExists(sql, "games")) return;
  endOffers(
    sql,
    sql
      .exec<{ session_id: string; user_id: string }>(
        `SELECT o.session_id, o.user_id FROM sharpen_offers o JOIN games g ON g.id = o.game_id
         WHERE o.session_id = ? AND o.outcome IS NULL AND g.starts_at < ?`,
        config.id,
        lastSlotEnd(config),
      )
      .toArray(),
    "withdrawn",
    now,
  );
}

onGameMerged(
  "sharpen_offers",
  (sql, from, to) =>
    sql.exec(
      "UPDATE OR IGNORE sharpen_offers SET game_id = ? WHERE game_id = ?",
      to,
      from,
    ),
  { tables: ["sharpen_offers"] },
);

/** A game cancelled, deleted or moved before the session's last slot withdraws its outstanding offers. Runs in the caller's transaction. */
export function withdrawGameOffers(sql: Sql, gameId: string, now: number) {
  const rows = sql
    .exec<{ session_id: string; user_id: string }>(
      "SELECT session_id, user_id FROM sharpen_offers WHERE game_id = ? AND outcome IS NULL",
      gameId,
    )
    .toArray();
  if (!rows.length) return;
  const game = sql
    .exec<{ starts_at: number; status: string; archived_at: number | null }>(
      "SELECT starts_at, status, archived_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  const startsAt =
    game?.status === "scheduled" && !game.archived_at ? game.starts_at : null;
  endOffers(
    sql,
    rows.filter((row) => {
      if (startsAt === null) return true;
      const config = sessionConfig(sql, row.session_id);
      return !config || lastSlotEnd(config) > startsAt;
    }),
    "withdrawn",
    now,
  );
}

export type PendingEdit = {
  session_id: string;
  user_id: string;
  channel_id: string;
  message_id: string;
  outcome: string;
  attempts: number;
};
/** Delivered offer DMs whose offer has ended and that were not edited yet. */
export function pendingEdits(sql: Sql, limit: number): PendingEdit[] {
  return sql
    .exec<PendingEdit>(
      `SELECT m.session_id, m.user_id, m.channel_id, m.message_id, o.outcome, m.attempts
       FROM offer_messages m JOIN sharpen_offers o ON o.session_id = m.session_id AND o.user_id = m.user_id
       WHERE o.outcome IS NOT NULL AND m.edited_at IS NULL ORDER BY o.decided_at LIMIT ?`,
      limit,
    )
    .toArray();
}

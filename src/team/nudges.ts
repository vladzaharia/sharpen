import { Temporal } from "@js-temporal/polyfill";
import { enqueueNotice } from "../core/delivery";
import type { Core } from "../core/module";
import { type Answer, answersFor } from "./availability";
import { GAME_SQL, teamMemberIds } from "./card";
import {
  answeredForMessage,
  type DmGame,
  gameDayMessage,
  nudgeMessage,
} from "./dm-messages";
import { candidates, gameSeasonStarted, quietTimes } from "./posts";
import { reminderLevel } from "./reminders";
import { gameSettings } from "./settings";
import { quietAdjust } from "./timing";

/** The nudge and the game-day DM never wait past an hour before the game (design 8.4). */
const LATEST_BEFORE = 60 * 60;
const GAME_DAY_LEAD = 3 * 60 * 60;
/** `nudges.by` of a game-day DM; a nudge row names who sent it, or `auto`. */
const GAME_DAY = "gameday";
const AUTO = "auto";

type Sql = SqlStorage;
type Kind = "nudge" | "gameday";
type Game = DmGame & {
  time_zone: string;
  local_date: string;
  moved_at: number | null;
  archived_at: number | null;
};

export const nudgeNoticeId = (
  gameId: string,
  startsAt: number,
  userId: string,
) => `game:${gameId}:nudge:${startsAt}:${userId}`;
export const gameDayNoticeId = (
  gameId: string,
  startsAt: number,
  userId: string,
) => `game:${gameId}:gameday:${startsAt}:${userId}`;

/** When each person was last nudged for a game's current start time (a move starts afresh), in seconds; game-day DMs are not nudges. A player is nudged once per start time, whoever sends it. */
export function lastNudges(sql: Sql, gameId: string): Map<string, number> {
  const moved =
    sql
      .exec<{ moved_at: number | null }>(
        "SELECT moved_at FROM games WHERE id = ?",
        gameId,
      )
      .toArray()[0]?.moved_at ?? 0;
  return new Map(
    sql
      .exec<{ person_id: string; at: number }>(
        "SELECT person_id, MAX(at) AS at FROM nudges WHERE game_id = ? AND by != ? AND at >= ? GROUP BY person_id",
        gameId,
        GAME_DAY,
        moved,
      )
      .toArray()
      .map((row) => [row.person_id, row.at]),
  );
}

/** The team's people a nudge can reach: no reply or Maybe, with a Discord account. */
export function nudgeable(sql: Sql, gameId: string, teamId: string): string[] {
  const answered = new Map(
    answersFor(sql, gameId).map((row) => [row.person_id, row.status]),
  );
  const accounts = new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM profiles")
      .toArray()
      .map((row) => row.person_id),
  );
  return teamMemberIds(sql, teamId).filter(
    (id) => accounts.has(id) && (answered.get(id) ?? "maybe") === "maybe",
  );
}

const guildOf = (core: Core) => core.storage.kv.get<string>("guild-id");

const live = (game: Game, now: number) =>
  ["scheduled", "postponed"].includes(game.status) &&
  !game.archived_at &&
  now < game.starts_at;

const findGame = (sql: Sql, gameId: string) =>
  sql.exec<Game>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

type Recipient = { discordId: string; personId: string };
/** The team's people with an account, by Discord id. */
function members(sql: Sql, teamId: string): Recipient[] {
  const ids = new Set(teamMemberIds(sql, teamId));
  return sql
    .exec<{ discord_id: string; person_id: string }>(
      "SELECT discord_id, person_id FROM profiles WHERE person_id IS NOT NULL",
    )
    .toArray()
    .filter((row) => ids.has(row.person_id))
    .map((row) => ({ discordId: row.discord_id, personId: row.person_id }));
}

const blocked = (sql: Sql, discordId: string) =>
  sql
    .exec(
      "SELECT 1 FROM dm_channels WHERE user_id = ? AND blocked_at IS NOT NULL",
      discordId,
    )
    .toArray().length > 0;

/** Whether this player was already sent that kind of DM for the game's current start time (a move starts afresh). */
const sentFor = (sql: Sql, game: Game, personId: string, kind: Kind) =>
  sql
    .exec(
      "SELECT 1 FROM nudges WHERE game_id = ? AND person_id = ? AND at >= ? AND (by = ?) = ?",
      game.id,
      personId,
      game.moved_at ?? 0,
      GAME_DAY,
      kind === "gameday" ? 1 : 0,
    )
    .toArray().length > 0;

/** Who sent the player's DM of this kind for the current start time: `auto` for the schedule. */
const sentBy = (sql: Sql, game: Game, personId: string, kind: Kind) =>
  sql
    .exec<{ by: string }>(
      "SELECT by FROM nudges WHERE game_id = ? AND person_id = ? AND at >= ? AND (by = ?) = ? ORDER BY at DESC LIMIT 1",
      game.id,
      personId,
      game.moved_at ?? 0,
      GAME_DAY,
      kind === "gameday" ? 1 : 0,
    )
    .toArray()[0]?.by;

export const cardUrl = (core: Core, guildId: string, gameId: string) => {
  const post = core.storage.sql
    .exec<{ channel_id: string; message_id: string }>(
      "SELECT channel_id, message_id FROM posts WHERE id = ? AND message_id IS NOT NULL",
      `game:${gameId}:card`,
    )
    .toArray()[0];
  return post
    ? `https://discord.com/channels/${guildId}/${post.channel_id}/${post.message_id}`
    : undefined;
};

/** Who gets each DM, by the reminder level of 8.4: a nudge goes to All only, a game-day DM to All and Game day only. */
const LEVELS: Record<Kind, readonly string[]> = {
  nudge: ["all"],
  gameday: ["all", "gameday"],
};
/** Statuses that get each DM: a nudge goes to No reply and Maybe, a game-day DM to In. */
const wants = (kind: Kind, status: Answer | undefined) =>
  kind === "nudge" ? status !== "in" && status !== "out" : status === "in";

function queue(
  core: Core,
  game: Game,
  kind: Kind,
  by: string,
  at: number,
  now: number,
  only?: ReadonlySet<string>,
): number {
  const sql = core.storage.sql;
  const guildId = guildOf(core);
  if (!guildId) return 0;
  const answers = new Map(
    answersFor(sql, game.id).map((row) => [row.person_id, row]),
  );
  let queued = 0;
  for (const who of members(sql, game.team_id)) {
    if (only && !only.has(who.personId)) continue;
    const mine = answers.get(who.personId) ?? null;
    if (!wants(kind, mine?.status)) continue;
    if (!LEVELS[kind].includes(reminderLevel(sql, who.personId))) continue;
    if (blocked(sql, who.discordId) || sentFor(sql, game, who.personId, kind))
      continue;
    enqueueNotice(core.storage, {
      id:
        kind === "nudge"
          ? nudgeNoticeId(game.id, game.starts_at, who.discordId)
          : gameDayNoticeId(game.id, game.starts_at, who.discordId),
      userId: who.discordId,
      module: "team",
      at: at * 1000,
      message:
        kind === "nudge"
          ? nudgeMessage(game, guildId, mine)
          : gameDayMessage(game, guildId, cardUrl(core, guildId, game.id)),
    });
    sql.exec(
      "INSERT OR IGNORE INTO nudges (game_id, person_id, at, by) VALUES (?, ?, ?, ?)",
      game.id,
      who.personId,
      now,
      kind === "gameday" ? GAME_DAY : by,
    );
    queued++;
  }
  return queued;
}

/** What a manual nudge did: how many DMs were queued, when they go out (epoch seconds), or that quiet hours left no time before the game. */
export type NudgeResult = {
  queued: number;
  at: number;
  quiet: boolean;
  /** True when the game's season has not started: nothing goes out for it yet. */
  season?: boolean;
};

/**
 * A Captain's or Alternate's nudge (design 8.4, 8.7): queues the nudge DM for the game's
 * players with no reply or Maybe, or for `personIds` among them. It goes now, or at the end
 * of quiet hours when that is no later than an hour before the game; when it is, nothing is
 * queued and `quiet` is true. A player gets one nudge per start time, whoever sends it; a
 * player on Game day only or Essentials only, or whose DMs are blocked, gets none. `now` is
 * epoch seconds.
 */
export function queueNudge(
  core: Core,
  gameId: string,
  by: string,
  personIds?: readonly string[],
  now = Math.floor(Date.now() / 1000),
): NudgeResult {
  const game = findGame(core.storage.sql, gameId);
  if (!game || !live(game, now)) return { queued: 0, at: now, quiet: false };
  if (!gameSeasonStarted(core.storage.sql, game.id))
    return { queued: 0, at: now, quiet: false, season: true };
  const time = quietTimes(core);
  const at = time
    ? quietAdjust(
        now,
        game.starts_at - LATEST_BEFORE,
        time.timeZone,
        time.team.quietStart,
        time.team.quietEnd,
      )
    : now;
  if (at < now) return { queued: 0, at: now, quiet: true };
  return {
    queued: queue(
      core,
      game,
      "nudge",
      by,
      at,
      now,
      personIds && new Set(personIds),
    ),
    at,
    quiet: false,
  };
}

/** When the game's league season was started, in epoch seconds; null for a manual game or a season not started. */
const seasonStartedAt = (sql: Sql, gameId: string): number | null =>
  sql
    .exec<{ started_at: number | null }>(
      "SELECT s.started_at FROM games g JOIN league_seasons s ON s.provider = g.provider AND s.league_ref = g.league_ref AND s.season_ref = g.season_ref WHERE g.id = ?",
      gameId,
    )
    .toArray()[0]?.started_at ?? null;

/** The adjusted time, or undefined when quiet hours leave none before the latest: the DM is not sent. */
const allowed = (at: number, now: number) => (at < now ? undefined : at);

/** When a nudge is due: the nudge time, quiet hours included; undefined when the team's nudge is off. */
export function nudgeDueAt(
  sql: Sql,
  game: Pick<Game, "team_id" | "starts_at"> & { id?: string },
  time: NonNullable<ReturnType<typeof quietTimes>>,
  now: number,
): number | undefined {
  const settings = gameSettings(sql, game.team_id);
  if (!settings.nudge) return undefined;
  // A season started inside the nudge window opens with the card alone: the nudge time had passed
  // before anyone could answer, so a nudge now would land with the card, on the whole roster.
  const started = game.id ? seasonStartedAt(sql, game.id) : null;
  if (
    started !== null &&
    started > game.starts_at - settings.nudge_minutes * 60
  )
    return undefined;
  return allowed(
    quietAdjust(
      Math.max(game.starts_at - settings.nudge_minutes * 60, now),
      game.starts_at - LATEST_BEFORE,
      time.timeZone,
      time.team.quietStart,
      time.team.quietEnd,
    ),
    now,
  );
}

/** When the game-day DM is due: noon on the game's day, or three hours before; undefined when off. */
export function gameDayDueAt(
  sql: Sql,
  game: Pick<Game, "team_id" | "starts_at" | "time_zone" | "local_date">,
  time: NonNullable<ReturnType<typeof quietTimes>>,
  now: number,
): number | undefined {
  const { gameday } = gameSettings(sql, game.team_id);
  if (gameday === "off") return undefined;
  const lead = game.starts_at - GAME_DAY_LEAD;
  const noon = Math.floor(
    Temporal.PlainDate.from(game.local_date).toZonedDateTime({
      timeZone: game.time_zone,
      plainTime: "12:00",
    }).epochMilliseconds / 1000,
  );
  // A game before one o'clock has no noon to wait for.
  const base =
    gameday === "3h" || noon > game.starts_at - LATEST_BEFORE ? lead : noon;
  return allowed(
    quietAdjust(
      Math.max(base, now),
      game.starts_at - LATEST_BEFORE,
      time.timeZone,
      time.team.quietStart,
      time.team.quietEnd,
    ),
    now,
  );
}

/** Queues the nudges and game-day DMs that are due. Safe to run again. Returns how many were queued. */
export function planNotices(core: Core, now: number): number {
  const time = quietTimes(core);
  if (!time) return 0;
  const sql = core.storage.sql;
  let queued = 0;
  for (const { id } of candidates(core, now)) {
    const game = findGame(sql, id);
    if (!game) continue;
    const nudge = nudgeDueAt(sql, game, time, now);
    const day = gameDayDueAt(sql, game, time, now);
    if (nudge === undefined && day === undefined) continue;
    queued += core.storage.transactionSync(() => {
      let n = 0;
      if (nudge !== undefined && nudge <= now)
        n += queue(core, game, "nudge", AUTO, now, now);
      if (day !== undefined && day <= now)
        n += queue(core, game, "gameday", AUTO, now, now);
      return n;
    });
  }
  return queued;
}

/** Epoch ms at which the next nudge or game-day DM falls due. */
export function noticeWakes(core: Core, now: number): number[] {
  const time = quietTimes(core);
  if (!time) return [];
  const sql = core.storage.sql;
  let next = Infinity;
  for (const { id } of candidates(core, now)) {
    const game = findGame(sql, id);
    if (!game) continue;
    for (const at of [
      nudgeDueAt(sql, game, time, now),
      gameDayDueAt(sql, game, time, now),
    ])
      if (at !== undefined && at > now) next = Math.min(next, at);
  }
  return Number.isFinite(next) ? [next * 1000] : [];
}

const NUDGE = /^game:([^:]+):nudge:(\d+):(.+)$/;
const GAME_DAY_ID = /^game:([^:]+):gameday:(?:(\d+):)?(.+)$/;
const ANSWERED_ID = /^game:([^:]+):answered:/;

/**
 * Before a scheduled DM goes out (design 8.4, 8.7): it is re-checked from the stored state,
 * and dropped when the game is cancelled, over or moved, the player left the team, answered
 * since it was queued, or changed their reminder level. A nudge is rewritten to the player's
 * current answer. Other notices are sent as they are.
 */
export function noticeReady(
  core: Core,
  noticeId: string,
  nowMs = Date.now(),
): "send" | "drop" {
  const answered = ANSWERED_ID.exec(noticeId);
  // Answered for you follows the same season gate as every other notice of a team.
  if (answered)
    return quietTimes(core) &&
      gameSeasonStarted(core.storage.sql, answered[1] ?? "")
      ? "send"
      : "drop";
  const nudge = NUDGE.exec(noticeId);
  const match = nudge ?? GAME_DAY_ID.exec(noticeId);
  if (!match) return "send";
  const [, gameId = "", startsAt, discordId = ""] = match;
  const kind: Kind = nudge ? "nudge" : "gameday";
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  const game = findGame(sql, gameId);
  const guildId = guildOf(core);
  if (!game || !guildId || !live(game, now) || !gameSeasonStarted(sql, game.id))
    return "drop";
  // A move retires the notices of the old start time; the planner queues new ones.
  if (startsAt !== undefined && Number(startsAt) !== game.starts_at)
    return "drop";
  const who = members(sql, game.team_id).find((m) => m.discordId === discordId);
  if (!who) return "drop";
  const mine =
    answersFor(sql, game.id).find((row) => row.person_id === who.personId) ??
    null;
  if (!wants(kind, mine?.status)) return "drop";
  if (!LEVELS[kind].includes(reminderLevel(sql, who.personId))) return "drop";
  const settings = gameSettings(sql, game.team_id);
  // A Captain's own nudge stands when the team's schedule is off.
  const by = sentBy(sql, game, who.personId, kind);
  if (kind === "nudge" && by === AUTO && !settings.nudge) return "drop";
  if (kind === "gameday" && settings.gameday === "off") return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      kind === "nudge"
        ? nudgeMessage(game, guildId, mine)
        : gameDayMessage(game, guildId, cardUrl(core, guildId, game.id)),
    ),
    noticeId,
  );
  return "send";
}

/** Drops stored Nudge picks of games that are gone or started. */
export function prunePicks(core: Core, now: number): void {
  for (const [key] of core.storage.kv.list({ prefix: "tm-pick:" })) {
    const game = findGame(core.storage.sql, key.split(":")[1] ?? "");
    if (!game || !live(game, now)) core.storage.kv.delete(key);
  }
}

/** The Answered for you DM (design 8.7): to a player with an account on level All or Game day only, never to a blocked one. */
export function queueAnsweredFor(
  core: Core,
  gameId: string,
  personId: string,
  status: Answer,
  by: { name: string; rank: "captain" | "alternate" },
  now: number,
): boolean {
  const sql = core.storage.sql;
  const guildId = guildOf(core);
  const game = findGame(sql, gameId);
  if (!guildId || !game) return false;
  if (!quietTimes(core) || !gameSeasonStarted(sql, game.id)) return false;
  const who = members(sql, game.team_id).find((m) => m.personId === personId);
  if (!who || blocked(sql, who.discordId)) return false;
  if (!LEVELS.gameday.includes(reminderLevel(sql, personId))) return false;
  enqueueNotice(core.storage, {
    id: `game:${gameId}:answered:${now}:${who.discordId}`,
    userId: who.discordId,
    module: "team",
    message: answeredForMessage(game, guildId, status, by),
  });
  return true;
}

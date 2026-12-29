import { Temporal } from "@js-temporal/polyfill";
import { enqueueNotice } from "../core/delivery";
import type { Core } from "../core/module";
import { quietSpan } from "../core/quiet-hours";
import { InputError } from "../errors";
import { namesOf, numberOf, spellingsOf } from "../people/facts";
import { changedPicture, crestPicture, yoursPicture } from "../pictures/game";
import { orWords } from "../pictures/post";
import { dutyPicture } from "../pictures/team";
import type { Message } from "../protocol";
import { sha256Hex } from "../sha256";
import {
  type Answer,
  answerAndPlace,
  answerOf,
  heldAnswersFor,
  shownAnswers,
} from "./availability";
import { forgetSeats } from "./captain/first-evening";
import { GAME_SQL, lineupRowFor, opponentImage, teamMemberIds } from "./card";
import {
  changeEditTarget,
  forgetManyGames,
  gamesOfMessage,
  keepManyGames,
  recordChange,
  rinkJustChanged,
  severalChanged,
} from "./change-notices";
import { cannotContact, contactLimits } from "./contact";
import {
  type AnsweredBy,
  type AnsweredLine,
  answeredForMessage,
  cancelledMessage,
  type DmGame,
  dutyMessage,
  lineupChangedMessage,
  type MovedLine,
  movedManyMessage,
  movedMessage,
  movedUpMessage,
  type ToAnswer,
  toAnswerMessage,
} from "./dm-messages";
import type { Duty } from "./duties";
import { onGameMerged } from "./league/game-merged";
import { newRoomMessage, nightMessage } from "./night-dm";
import { keepDmOffer } from "./offer-discord";
import { candidates, gameSeasonStarted, quietTimes } from "./posts";
import { levelSends, reminderLevel } from "./reminders";
import { type TeamRoom, teamRoom } from "./rink/room";
import { privatePlaceLine } from "./rink/room-controls";
import {
  ensureRoster,
  type PublishedSlot,
  publishedSpot,
  slotKind,
} from "./roster";
import { gameSettings } from "./settings";
import { lineupOptions } from "./smartmatch/method";
import { redrawn } from "./ticket/answers";
import { nextAfter } from "./ticket/changed";
import { quietAdjust } from "./timing";
import { waitlistPlace } from "./waitlist";

/** The nudge and the game-day DM never wait past an hour before the game (design 8.4). */
const LATEST_BEFORE = 60 * 60;
const GAME_DAY_LEAD = 3 * 60 * 60;
/** His night goes this long before the puck drops. */
export const NIGHT_LEAD = 90 * 60;
/** `nudges.by` of a game-day DM; a nudge row names who sent it, or `auto`. */
const GAME_DAY = "gameday";
const AUTO = "auto";

type Sql = Pick<SqlStorage, "exec">;
type Kind = "nudge" | "gameday";
type Game = DmGame & {
  time_zone: string;
  local_date: string;
  moved_at: number | null;
  previous_starts_at: number | null;
  revision: number;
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

/** A game listed in a message this long before its own reminder was due counts as reminded. */
const LISTED_COUNTS = 24 * 60 * 60;

/**
 * The rows that count for the game's current start time (a move starts afresh), newest first. A person's reminder and a
 * game-day DM always count. The schedule's counts only from a day before the game's own due time: a game merely listed
 * with an earlier one still gets its own.
 */
const countedRows = (
  sql: Sql,
  game: Pick<Game, "id" | "team_id" | "starts_at" | "moved_at">,
) =>
  sql
    .exec<{ person_id: string; at: number; by: string }>(
      "SELECT person_id, at, by FROM nudges WHERE game_id = ? AND at >= ? AND (by != ? OR at >= ?) ORDER BY at DESC",
      game.id,
      game.moved_at ?? 0,
      AUTO,
      game.starts_at -
        gameSettings(sql, game.team_id).nudge_minutes * 60 -
        LISTED_COUNTS,
    )
    .toArray();

/** When each person was last nudged for a game's current start time, in seconds; game-day DMs are not nudges. A player is nudged once per start time, whoever sends it. */
export function lastNudges(sql: Sql, gameId: string): Map<string, number> {
  const game = findGame(sql, gameId);
  const nudged = new Map<string, number>();
  for (const row of game ? countedRows(sql, game) : [])
    if (row.by !== GAME_DAY && !nudged.has(row.person_id))
      nudged.set(row.person_id, row.at);
  return nudged;
}

/** The team's people a nudge can reach: no reply or Maybe, with a Discord account. */
export function nudgeable(sql: Sql, gameId: string, teamId: string): string[] {
  const answered = new Map(
    shownAnswers(sql, gameId).map((row) => [row.person_id, row.status]),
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
  game.status === "scheduled" && !game.archived_at && now < game.starts_at;

export const findGame = (sql: Sql, gameId: string) =>
  sql.exec<Game>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];

// Only the comparison belongs in delivery history, not a copy of a teammate's name or room.
const placeKey = (game: Game, room: TeamRoom) =>
  sha256Hex(new TextEncoder().encode(privatePlaceLine(game, room)));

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

/** The one question asked before a person is shown a team's game: are they on the team now? */
const memberOf = (sql: Sql, teamId: string, discordId: string) =>
  members(sql, teamId).find((m) => m.discordId === discordId);

/** A sub who took a spot in the game, also one whose passed-on yes was taken back, and the ask that brought them; `noted` when a Captain or Alternate passed on their yes. */
const guestOf = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec<{ discordId: string; askId: string; noted: number }>(
      `SELECT r.discord_id AS discordId, a.id AS askId, p.answered_by IS NOT NULL AS noted
       FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id JOIN profiles r ON r.person_id = p.person_id
       WHERE a.game_id = ?1 AND p.person_id = ?2 AND (p.state = 'accepted' OR (p.state = 'declined' AND p.answered_by IS NOT NULL
         AND EXISTS (SELECT 1 FROM availability v WHERE v.game_id = ?1 AND v.person_id = ?2 AND v.guest = 1)))
       ORDER BY a.started_at DESC LIMIT 1`,
      gameId,
      personId,
    )
    .toArray()[0];

/** Everyone a change to the game can reach: the team's people, and the subs who took a spot, each with the ask that brought them. */
export function players(
  sql: Sql,
  game: Pick<Game, "id" | "team_id">,
): (Recipient & { askId?: string })[] {
  const team = members(sql, game.team_id);
  const known = new Set(team.map((who) => who.personId));
  const subs = sql
    .exec<{ person_id: string }>(
      "SELECT DISTINCT p.person_id FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id WHERE a.game_id = ? AND p.state = 'accepted'",
      game.id,
    )
    .toArray()
    .flatMap(({ person_id: personId }) => {
      const sub = known.has(personId)
        ? undefined
        : guestOf(sql, game.id, personId);
      return sub
        ? [{ discordId: sub.discordId, personId, askId: sub.askId }]
        : [];
    });
  return [...team, ...subs];
}

const blocked = (sql: Sql, discordId: string) =>
  sql
    .exec(
      "SELECT 1 FROM dm_channels WHERE user_id = ? AND blocked_at IS NOT NULL",
      discordId,
    )
    .toArray().length > 0;

/** Who sent the player's DM of this kind for the current start time: `auto` for the schedule, undefined for none. */
const sentBy = (sql: Sql, game: Game, personId: string, kind: Kind) =>
  countedRows(sql, game).find(
    (row) =>
      row.person_id === personId &&
      (row.by === GAME_DAY) === (kind === "gameday"),
  )?.by;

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

/** Statuses that get each DM: a nudge goes to No reply and Maybe, a game-day DM to In. */
const wants = (kind: Kind, status: Answer | undefined) =>
  kind === "nudge" ? status !== "in" && status !== "out" : status === "in";

/** The players a DM of this kind goes to for the game's current start time, with their answers. */
function recipients(
  sql: Sql,
  game: Game,
  kind: Kind,
  only?: ReadonlySet<string>,
) {
  const answers = new Map(
    shownAnswers(sql, game.id).map((row) => [row.person_id, row]),
  );
  return members(sql, game.team_id).flatMap((who) => {
    if (only && !only.has(who.personId)) return [];
    const mine = answers.get(who.personId) ?? null;
    if (!wants(kind, mine?.status)) return [];
    if (!levelSends(reminderLevel(sql, who.personId), kind)) return [];
    if (blocked(sql, who.discordId) || sentBy(sql, game, who.personId, kind))
      return [];
    return [{ who, mine }];
  });
}

/**
 * The people a nudge would reach right now, by person id: no reply or Maybe, on the All
 * level, not blocked, not nudged already for this start time. Empty for a game that is
 * not live or whose season has not started. A caller leaves out their own person.
 */
export function nudgeReach(
  sql: Sql,
  gameId: string,
  now = Math.floor(Date.now() / 1000),
  actorId?: string,
): string[] {
  const game = findGame(sql, gameId);
  if (!game || !live(game, now) || !gameSeasonStarted(sql, gameId)) return [];
  return nudgeTargets(sql, gameId, actorId);
}

/** The same people whether or not the season has started. */
export function nudgeTargets(
  sql: Sql,
  gameId: string,
  actorId?: string,
): string[] {
  const game = findGame(sql, gameId);
  if (!game) return [];
  const limited = contactLimits(sql, actorId).people;
  return recipients(sql, game, "nudge")
    .map(({ who }) => who.personId)
    .filter((id) => !limited.has(id));
}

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
  const room = teamRoom(sql, game.id, now);
  if (!room) return 0;
  let queued = 0;
  for (const { who } of recipients(sql, game, kind, only)) {
    if (kind === "nudge" && by !== AUTO && cannotContact(sql, by, who.personId))
      continue;
    const id =
      kind === "nudge"
        ? nudgeNoticeId(game.id, game.starts_at, who.discordId)
        : gameDayNoticeId(game.id, game.starts_at, who.discordId);
    // The schedule asks about every game at once; a Captain's nudge is about their one game.
    const asked =
      kind !== "nudge"
        ? []
        : by === AUTO
          ? alsoAsked(core, game, who, now)
          : [game];
    const rows = asked.map((one) => ({
      game_id: one.id,
      asked: answerNow(sql, one.id, who.discordId),
    }));
    const message =
      kind === "nudge"
        ? askedMessage(core, who.discordId, rows, now)
        : nightMessage(core, game, who.personId, { room });
    if (!message) continue;
    if (kind === "nudge") core.storage.kv.put(askedKey(id), rows);
    if (kind === "gameday")
      core.storage.kv.put(`gdroom:${id}`, room.label?.trim() ?? "");
    enqueueNotice(core.storage, {
      id,
      userId: who.discordId,
      ring:
        kind === "nudge"
          ? "dm.toAnswer"
          : game.kind === "practice"
            ? "dm.practiceNight"
            : "dm.night",
      startsAt: game.starts_at,
      module: "team",
      at: at * 1000,
      message,
    });
    // A row that did not count, written in this same second, gives way to the one that does.
    for (const one of kind === "nudge" ? asked : [game])
      sql.exec(
        "INSERT OR REPLACE INTO nudges (game_id, person_id, at, by) VALUES (?, ?, ?, ?)",
        one.id,
        who.personId,
        now,
        kind === "gameday" ? GAME_DAY : by,
      );
    queued++;
  }
  // An open Game Day screen reads who was nudged, so a nudge moves the game's revision.
  if (queued && kind === "nudge")
    sql.exec(
      "UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = ?",
      game.id,
    );
  return queued;
}

/** Games one message asks about: five at most. */
const MOST_ASKED = 5;
/** `kv` key of the games a queued games-to-answer DM asks about. */
const askedKey = (noticeId: string) => `to-answer:${noticeId}`;
/** `kv` key of what that DM shows as it goes out, kept until Discord has it. */
const shownKey = (noticeId: string) => `to-answer-shown:${noticeId}`;
type AskedRow = { game_id: string; asked: string };

/**
 * The games a waiting DM asks about. A merge of games renames the notice and marks it with the pair (`merged`): the list
 * kept under an earlier id comes along, and every id inside it follows its game.
 */
function carryAsked(core: Core, noticeId: string): AskedRow[] | undefined {
  const stored = core.storage.sql
    .exec<{ merged: string }>(
      "SELECT json_extract(message, '$.merged') AS merged FROM notices WHERE id = ? AND json_extract(message, '$.merged') IS NOT NULL",
      noticeId,
    )
    .toArray()[0];
  if (!stored) return core.storage.kv.get<AskedRow[]>(askedKey(noticeId));
  const merged: [string, string][] = JSON.parse(stored.merged);
  const ids = [noticeId];
  for (const [from, to] of merged.toReversed()) {
    const survivor = `game:${to}:`;
    for (const id of [...ids])
      if (id.startsWith(survivor))
        ids.push(`game:${from}:${id.slice(survivor.length)}`);
  }
  const rows = new Map<string, AskedRow>();
  let found = false;
  for (const id of ids) {
    const list = core.storage.kv.get<AskedRow[]>(askedKey(id));
    if (!list) continue;
    found = true;
    core.storage.kv.delete(askedKey(id));
    for (const row of list) {
      const game_id = merged.reduce(
        (at, [from, to]) => (at === from ? to : at),
        row.game_id,
      );
      rows.set(game_id, { ...row, game_id });
    }
  }
  if (!found) return undefined;
  core.storage.kv.put(askedKey(noticeId), [...rows.values()]);
  return [...rows.values()];
}

/** Every game this player is to be asked about now: the one that fell due, and their other games without an answer. */
function alsoAsked(
  core: Core,
  first: Game,
  who: Recipient,
  now: number,
): Game[] {
  const sql = core.storage.sql;
  const only = new Set([who.personId]);
  const more = candidates(core, now).flatMap(({ id }) => {
    const game = id === first.id ? undefined : findGame(sql, id);
    return game &&
      live(game, now) &&
      gameSeasonStarted(sql, game.id) &&
      recipients(sql, game, "nudge", only).length
      ? [game]
      : [];
  });
  const byStart = (a: Game, b: Game) => a.starts_at - b.starts_at;
  const time = quietTimes(core);
  const due = (game: Game) =>
    time && (nudgeDueAt(sql, game, time, now) ?? Infinity) <= now ? 0 : 1;
  // A game that has fallen due stays before one only listed: its row is what stops it falling due again.
  const rest = more.sort((a, b) => due(a) - due(b) || byStart(a, b));
  return [first, ...rest.slice(0, MOST_ASKED - 1)].sort(byStart);
}

/** The games-to-answer message as it stands: a game stays until it is answered, and an answered one is a line. */
export function askedMessage(
  core: Core,
  discordId: string,
  rows: readonly AskedRow[],
  now: number,
): Message | undefined {
  const sql = core.storage.sql;
  const guildId = guildOf(core);
  if (!guildId) return undefined;
  const games = rows
    .flatMap((row) => {
      const game = findGame(sql, row.game_id);
      const person =
        game && live(game, now) && memberOf(sql, game.team_id, discordId);
      return game && person ? [{ game, person, asked: row.asked }] : [];
    })
    .sort((a, b) => a.game.starts_at - b.game.starts_at);
  if (!games.length) return undefined;
  const open: ToAnswer[] = [];
  const answered: AnsweredLine[] = [];
  for (const { game, person, asked } of games) {
    const answers = shownAnswers(sql, game.id);
    const mine = answers.find((row) => row.person_id === person.personId);
    const status = mine?.status;
    if (status && status !== asked)
      answered.push({
        game,
        status,
        place: waitlistPlace(sql, game.id, person.personId),
      });
    else
      open.push({
        game,
        thumb: opponentImage(core, game)[0],
        in: answers.filter((row) => row.status === "in").length,
      });
  }
  return toAnswerMessage(guildId, open, answered);
}

/** A sent games-to-answer message none of whose games is the reader's to answer any more. */
const askedGone = (core: Core) => toAnswerMessage(guildOf(core) ?? "", [], []);

/** What each game of a message has now, so a later change is found. */
const answerNow = (sql: Sql, gameId: string, discordId: string) =>
  sql
    .exec<{ status: string }>(
      "SELECT a.status FROM availability a JOIN profiles r ON r.person_id = a.person_id WHERE a.game_id = ? AND r.discord_id = ?",
      gameId,
      discordId,
    )
    .toArray()[0]?.status ?? "";

/** The rows of the games-to-answer DM a press came from, drawn again; the pressed game counts as answered. */
export function redrawAsked(
  core: Core,
  discordId: string,
  messageId: string,
  gameId: string,
  now: number,
): Message | undefined {
  const sql = core.storage.sql;
  sql.exec(
    "UPDATE person_messages SET asked = 'pressed' WHERE kind = 'answer' AND message_id = ? AND game_id = ?",
    messageId,
    gameId,
  );
  const rows = sql
    .exec<AskedRow>(
      "SELECT game_id, asked FROM person_messages WHERE kind = 'answer' AND message_id = ? AND user_id = ?",
      messageId,
      discordId,
    )
    .toArray();
  for (const row of rows)
    sql.exec(
      "UPDATE person_messages SET place = ? WHERE kind = 'answer' AND game_id = ? AND user_id = ?",
      answerNow(sql, row.game_id, discordId),
      row.game_id,
      discordId,
    );
  return askedMessage(core, discordId, rows, now) ?? askedGone(core);
}

const ANSWERS_EDIT = /^answers:([^:]+):(.+)$/;
/** A message with a game whose answer is not the one it was drawn with. */
const STALE_ASKED = `SELECT DISTINCT p.message_id, p.user_id FROM person_messages p JOIN games g ON g.id = p.game_id
  WHERE p.kind = 'answer' AND g.status = 'scheduled' AND g.starts_at > ?
  AND p.place != COALESCE((SELECT a.status FROM availability a JOIN profiles r ON r.person_id = a.person_id
    WHERE a.game_id = p.game_id AND r.discord_id = p.user_id), '')`;

/** The timer runs even when the team module is not installed, so it asks for the table first. */
export const messagesInstalled = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'person_messages'",
    )
    .toArray().length > 0;

const staleAsked = (sql: Sql, now: number) =>
  sql.exec<{ message_id: string; user_id: string }>(STALE_ASKED, now).toArray();

/** An edit of one games-to-answer DM, drawn as it goes out. An edit makes no sound. */
const queueAskedEdit = (core: Core, messageId: string, userId: string) =>
  enqueueNotice(core.storage, {
    id: `answers:${messageId}:${userId}`,
    userId,
    ring: "dm.toAnswer",
    startsAt: null,
    module: "team",
    replace: true,
    at: Date.now() + EDIT_DEBOUNCE_MS,
    message: {} as Message,
  });

/** Queues one edit for each games-to-answer DM that an answer given elsewhere has left behind. */
function queueAskedEdits(core: Core, now: number) {
  const sql = core.storage.sql;
  for (const { message_id, user_id } of staleAsked(sql, now)) {
    queueAskedEdit(core, message_id, user_id);
    for (const { game_id } of sql
      .exec<{ game_id: string }>(
        "SELECT game_id FROM person_messages WHERE kind = 'answer' AND message_id = ?",
        message_id,
      )
      .toArray())
      sql.exec(
        "UPDATE person_messages SET place = ? WHERE kind = 'answer' AND game_id = ? AND user_id = ?",
        answerNow(sql, game_id, user_id),
        game_id,
        user_id,
      );
  }
}

/** Before a games-to-answer DM or an edit of one goes out: drawn from what is stored now. */
function askedReady(
  core: Core,
  noticeId: string,
  discordId: string,
  nowMs: number,
  rows: readonly AskedRow[],
  edit = false,
): "send" | "drop" {
  const now = Math.floor(nowMs / 1000);
  const message =
    askedMessage(core, discordId, rows, now) ??
    (edit ? askedGone(core) : undefined);
  if (!message) return "drop";
  core.storage.sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(message),
    noticeId,
  );
  return "send";
}

/** A games-to-answer DM reached its reader: one row for each game it asks about. */
function recordAsked(
  core: Core,
  noticeId: string,
  userId: string,
  sent: { channelId: string; messageId: string },
) {
  const shown = core.storage.kv.get<(AskedRow & { place: string })[]>(
    shownKey(noticeId),
  );
  core.storage.kv.delete(shownKey(noticeId));
  core.storage.kv.delete(askedKey(noticeId));
  // A game has one row for each reader, so this message takes it from an older one, which is then drawn again.
  const older = new Set<string>();
  for (const row of shown ?? []) {
    for (const { message_id } of core.storage.sql
      .exec<{ message_id: string }>(
        "SELECT message_id FROM person_messages WHERE kind = 'answer' AND game_id = ? AND user_id = ? AND message_id != ?",
        row.game_id,
        userId,
        sent.messageId,
      )
      .toArray())
      older.add(message_id);
    core.storage.sql.exec(
      `INSERT OR REPLACE INTO person_messages (kind, game_id, user_id, channel_id, message_id, place, asked, starts_at)
       SELECT 'answer', id, ?, ?, ?, ?, ?, starts_at FROM games WHERE id = ?`,
      userId,
      sent.channelId,
      sent.messageId,
      row.place,
      row.asked,
      row.game_id,
    );
  }
  for (const messageId of older) queueAskedEdit(core, messageId, userId);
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
 * player on Your night or Changes only, or whose DMs are blocked, gets none. `now` is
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

/**
 * When a player's night is due: ninety minutes before the start; undefined when off. A game so early that this falls in
 * the quiet hours is sent for at the end of the evening before, never at night.
 */
export function gameDayDueAt(
  sql: Sql,
  game: Pick<Game, "team_id" | "starts_at">,
  time: NonNullable<ReturnType<typeof quietTimes>>,
  now: number,
): number | undefined {
  if (gameSettings(sql, game.team_id).gameday === "off") return undefined;
  const latest = game.starts_at - LATEST_BEFORE;
  const { quietStart, quietEnd } = time.team;
  const due = quietAdjust(
    game.starts_at - NIGHT_LEAD,
    latest,
    time.timeZone,
    quietStart,
    quietEnd,
  );
  if (due >= now) return due;
  if (now > latest || quietSpan(now, time.timeZone, quietStart, quietEnd))
    return undefined;
  return now;
}

/** A Moved, Cancelled, Moved up or duty DM waits at this time until the team tick, which knows the quiet hours, sets its send time. */
const HOLD = 4_102_444_800_000;

/**
 * Releases the Moved, Cancelled, Moved up and duty DMs a change queued (design 8.4). The ring table says
 * which of them wait for quiet hours to end.
 */
function releaseChanges(core: Core, now: number) {
  core.storage.sql.exec(
    "UPDATE notices SET next_attempt = ? WHERE module = 'team' AND next_attempt = ?",
    now * 1000,
    HOLD,
  );
}

/** A night whose game has started and still has its buttons. */
const OPEN_NIGHTS = `FROM person_messages p JOIN games g ON g.id = p.game_id WHERE p.kind = 'night' AND p.closed = 0`;

/** At puck drop each night is redrawn once without its buttons. */
function closeNights(sql: Sql, now: number) {
  for (const row of sql
    .exec<{ game_id: string; user_id: string }>(
      `SELECT p.game_id, p.user_id ${OPEN_NIGHTS} AND g.starts_at <= ?`,
      now,
    )
    .toArray()) {
    enqueueNightEdit(sql, row.game_id, row.user_id, now * 1000);
    sql.exec(
      "UPDATE person_messages SET closed = 1 WHERE kind = 'night' AND game_id = ? AND user_id = ?",
      row.game_id,
      row.user_id,
    );
  }
}

/** Queues the nudges and game-day DMs that are due. Safe to run again. Returns how many were queued. */
export function planNotices(core: Core, now: number): number {
  releaseChanges(core, now);
  if (messagesInstalled(core.storage.sql)) {
    closeNights(core.storage.sql, now);
    queueAskedEdits(core, now);
  }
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
  const held = core.storage.sql
    .exec(
      "SELECT 1 FROM notices WHERE module = 'team' AND next_attempt = ?",
      HOLD,
    )
    .toArray();
  const sql = core.storage.sql;
  const messages = messagesInstalled(sql);
  if (held.length || (messages && staleAsked(sql, now).length))
    return [now * 1000];
  const drop = messages
    ? sql
        .exec<{ at: number | null }>(
          `SELECT MIN(g.starts_at) AS at ${OPEN_NIGHTS}`,
        )
        .one().at
    : null;
  const time = quietTimes(core);
  if (!time) return drop === null ? [] : [Math.max(drop, now) * 1000];
  let next = drop === null ? Infinity : Math.max(drop, now);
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

/**
 * When a game's draft lineup is due: noon on the game's day or three hours before, as the team chose; three hours
 * before when players get no message of their own.
 */
function draftDueAt(
  sql: Sql,
  game: Game,
  time: NonNullable<ReturnType<typeof quietTimes>>,
  now: number,
) {
  const lead = game.starts_at - GAME_DAY_LEAD;
  const { gameday } = gameSettings(sql, game.team_id);
  if (gameday === "off") return lead;
  const noon = Math.floor(
    Temporal.PlainDate.from(game.local_date).toZonedDateTime({
      timeZone: game.time_zone,
      plainTime: "12:00",
    }).epochMilliseconds / 1000,
  );
  // A game before one o'clock has no noon to wait for.
  const base =
    gameday === "3h" || noon > game.starts_at - LATEST_BEFORE ? lead : noon;
  return (
    allowed(
      quietAdjust(
        Math.max(base, now),
        game.starts_at - LATEST_BEFORE,
        time.timeZone,
        time.team.quietStart,
        time.team.quietEnd,
      ),
      now,
    ) ?? lead
  );
}

const hasRoster = (sql: Sql, gameId: string) =>
  sql
    .exec("SELECT 1 FROM rosters WHERE game_id = ? AND paused = 0", gameId)
    .toArray().length > 0;

/**
 * Starts the draft of every coming game that has none once its time is due, so the lineup exists before the game-day
 * DM is queued (`tick:lineups` runs before `tick:notices`). The first In starts one sooner (`rosterAnswered`).
 * Returns how many it started.
 */
export function draftLineups(core: Core, now: number): number {
  const time = quietTimes(core);
  if (!time) return 0;
  const sql = core.storage.sql;
  let started = 0;
  for (const { id } of candidates(core, now)) {
    const game = findGame(sql, id);
    if (
      !game ||
      !lineupOptions(sql, game.team_id).lineupEnabled ||
      hasRoster(sql, id) ||
      draftDueAt(sql, game, time, now) > now
    )
      continue;
    try {
      started += core.storage.transactionSync(() => {
        try {
          ensureRoster(sql, id, "auto", now);
          return 1;
        } catch (error) {
          if (error instanceof InputError) return 0;
          throw error;
        }
      });
    } catch {
      // One game's draft failing must not stop the others, or the publishes after them. The log names the game only.
      console.error(
        JSON.stringify({ event: "lineup_draft_failed", gameId: id }),
      );
    }
  }
  return started;
}

/** Epoch ms of the next draft still to come. */
export function draftWakes(core: Core, now: number): number[] {
  const time = quietTimes(core);
  if (!time) return [];
  const sql = core.storage.sql;
  let next = Infinity;
  for (const { id } of candidates(core, now)) {
    const game = findGame(sql, id);
    if (
      !game ||
      !lineupOptions(sql, game.team_id).lineupEnabled ||
      hasRoster(sql, id)
    )
      continue;
    const at = draftDueAt(sql, game, time, now);
    if (at > now) next = Math.min(next, at);
  }
  return Number.isFinite(next) ? [next * 1000] : [];
}

/**
 * Takes back the record of a nudge or game-day DM that was queued and never sent, so a
 * game that is called off and restored is nudged again (one nudge per start time means one sent).
 */
export function forgetUnsent(sql: Sql, gameId: string) {
  for (const [pattern, gameDay] of [
    [`game:${gameId}:nudge:`, 0],
    [`game:${gameId}:gameday:`, 1],
  ] as const)
    sql.exec(
      "DELETE FROM nudges WHERE game_id = ? AND (by = ?) = ? AND person_id IN (SELECT person_id FROM profiles WHERE person_id IS NOT NULL AND discord_id IN (SELECT user_id FROM notices WHERE substr(id, 1, length(?4)) = ?4))",
      gameId,
      GAME_DAY,
      gameDay,
      pattern,
    );
}

const MOVED = /^game:([^:]+):moved:(\d+):([rs]):(.+)$/;
const CANCELLED = /^game:([^:]+):cancelled:\d+:(.+)$/;
const NUDGE = /^game:([^:]+):nudge:(\d+):(.+)$/;
const GAME_DAY_ID = /^game:([^:]+):gameday:(?:(\d+):)?(.+)$/;
const GAME_DAY_EDIT = /^game:([^:]+):gdedit:(.+)$/;
const ANSWERED_ID = /^game:([^:]+):answered:(?:[^:]+:)?(.+)$/;
const DUTY_ID = /^game:([^:]+):duty:([a-z]+):(\d+):(.+)$/;
const MOVED_UP = /^game:([^:]+):movedup:(\d+):(.+)$/;

/** `kv` key of the games one person's single Moved DM of an upload names, with the times as the upload wrote them. */
export const movedManyKey = (noticeId: string) => `upload-moved:${noticeId}`;
export type MovedMany = {
  gameId: string;
  /** The start the upload gave the game; a game that moved again since is left out. */
  startsAt: number;
  /** The start it had before. */
  was: number;
  /** The game went to another date. */
  dated: boolean;
}[];

/** The Moved DM is sent or given up: its list of games goes with it. */
export const movedManyDone = (core: Core, noticeId: string) => {
  core.storage.kv.delete(movedManyKey(noticeId));
  forgetManyGames(core, noticeId);
};

/** The one Moved DM of a person whose several answered games an upload moved: only the moves that still hold are listed. */
function movedMany(
  core: Core,
  noticeId: string,
  discordId: string,
  nowMs: number,
  entries: MovedMany,
): "send" | "drop" {
  const sql = core.storage.sql;
  const guildId = guildOf(core);
  const lines: MovedLine[] = [];
  for (const entry of entries) {
    const game = findGame(sql, entry.gameId);
    const who = game
      ? players(sql, game).find((m) => m.discordId === discordId)
      : undefined;
    if (!game || !who || game.archived_at) continue;
    if (
      !live(game, Math.floor(nowMs / 1000)) ||
      entry.startsAt !== game.starts_at
    )
      continue;
    const mine = answerOf(sql, game.id, who.personId);
    if (entry.dated ? mine && !mine.reconfirm : mine?.status === "out")
      continue;
    lines.push({
      game,
      was: entry.was,
      to: entry.startsAt,
      thumb: opponentImage(core, game)[0],
      crest: crestPicture(core, game),
      status: mine?.status,
      dated: entry.dated,
    });
  }
  if (!guildId || !lines.length) {
    movedManyDone(core, noticeId);
    return "drop";
  }
  keepManyGames(
    core,
    noticeId,
    lines.map((line) => line.game.id),
  );
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(movedManyMessage(guildId, lines)),
    noticeId,
  );
  return "send";
}

/**
 * The Moved and Cancelled DMs are rebuilt from the stored game when they go out, and
 * dropped when the change no longer holds: the game moved again or came back, the
 * player left, or answered since. Undefined for any other notice.
 */
function changeReady(
  core: Core,
  noticeId: string,
  nowMs: number,
): "send" | "drop" | undefined {
  const moved = MOVED.exec(noticeId);
  const cancelled = moved ? null : CANCELLED.exec(noticeId);
  if (!moved && !cancelled) return undefined;
  const sql = core.storage.sql;
  const many = moved
    ? core.storage.kv.get<MovedMany>(movedManyKey(noticeId))
    : undefined;
  if (moved && many)
    return movedMany(core, noticeId, moved[4] ?? "", nowMs, many);
  const gameId = (moved ?? cancelled)?.[1] ?? "";
  const discordId = moved ? (moved[4] ?? "") : (cancelled?.[2] ?? "");
  const game = findGame(sql, gameId);
  const guildId = guildOf(core);
  if (!game || !guildId || game.archived_at) return "drop";
  const who = players(sql, game).find((m) => m.discordId === discordId);
  if (!who) return "drop";
  // A later change edits the message of the last one; one that spoke of several games still does.
  const target = changeEditTarget(core, noticeId);
  const several =
    target &&
    severalChanged(
      core,
      discordId,
      who.personId,
      gamesOfMessage(sql, discordId, target.messageId),
    );
  if (several) {
    sql.exec(
      "UPDATE notices SET message = ? WHERE id = ?",
      JSON.stringify(several),
      noticeId,
    );
    return "send";
  }
  if (cancelled) {
    if (!["cancelled", "postponed"].includes(game.status)) return "drop";
    sql.exec(
      "UPDATE notices SET message = ? WHERE id = ?",
      JSON.stringify(
        cancelledMessage(
          game,
          guildId,
          orWords(() => changedPicture(core, game)),
          // A sub hears of the one game they said yes to, nothing more of the team.
          game.status === "cancelled" && !who.askId
            ? nextAfter(core, game, Math.floor(nowMs / 1000))
            : undefined,
        ),
      ),
      noticeId,
    );
    return "send";
  }
  const dated = moved?.[3] === "r";
  if (
    !live(game, Math.floor(nowMs / 1000)) ||
    Number(moved?.[2]) !== game.starts_at
  )
    return "drop";
  const mine = answerAndPlace(sql, game.id, who.personId);
  // A player who has already said again is not asked; a same-day move tells only those still In or Maybe.
  if (dated ? mine && !mine.reconfirm : mine?.status === "out") return "drop";
  // Whether to ask is what the answer still waits for, not which move this DM was queued for.
  const reask = mine ? !!mine.reconfirm : dated;
  const rinkWas = rinkJustChanged(sql, game);
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      movedMessage(
        game,
        guildId,
        reask,
        mine,
        who.askId,
        reask && mine && mine.set_by !== who.personId
          ? spellingsOf(sql, [mine.set_by]).get(mine.set_by)?.[0]
          : undefined,
        rinkWas,
        orWords(() => changedPicture(core, game, rinkWas)),
      ),
    ),
    noticeId,
  );
  return "send";
}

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
  const changed = changeReady(core, noticeId, nowMs);
  if (changed) return changed;
  const duty = DUTY_ID.exec(noticeId);
  if (duty) return dutyReady(core, noticeId, duty, nowMs);
  const newRoom = NEW_ROOM.exec(noticeId);
  if (newRoom) return newRoomReady(core, noticeId, newRoom, nowMs);
  const up = MOVED_UP.exec(noticeId);
  if (up) return movedUpReady(core, noticeId, up, nowMs);
  const lineup = LINEUP_ID.exec(noticeId);
  if (lineup) return lineupReady(core, lineup, nowMs);
  const answered = ANSWERED_ID.exec(noticeId);
  if (answered) return answeredForReady(core, answered, nowMs);
  const edit = GAME_DAY_EDIT.exec(noticeId);
  if (edit) return gameDayEditReady(core, edit, nowMs);
  const answers = ANSWERS_EDIT.exec(noticeId);
  if (answers)
    return askedReady(
      core,
      noticeId,
      answers[2] ?? "",
      nowMs,
      core.storage.sql
        .exec<AskedRow>(
          "SELECT game_id, asked FROM person_messages WHERE kind = 'answer' AND message_id = ? AND user_id = ?",
          answers[1] ?? "",
          answers[2] ?? "",
        )
        .toArray(),
      true,
    );
  const nudge = NUDGE.exec(noticeId);
  const match = nudge ?? GAME_DAY_ID.exec(noticeId);
  if (!match) return "send";
  const [, gameId = "", startsAt, discordId = ""] = match;
  if (nudge) return nudgeReady(core, noticeId, discordId, nowMs);
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  const open = gameForNotice(core, gameId, now);
  if (!open) return "drop";
  const { game } = open;
  // A move retires the notices of the old start time; the planner queues new ones.
  if (startsAt !== undefined && Number(startsAt) !== game.starts_at)
    return "drop";
  const who = members(sql, game.team_id).find((m) => m.discordId === discordId);
  if (!who) return "drop";
  const mine =
    shownAnswers(sql, game.id).find((row) => row.person_id === who.personId) ??
    null;
  if (!wants("gameday", mine?.status)) return "drop";
  if (!levelSends(reminderLevel(sql, who.personId), "gameday")) return "drop";
  if (gameSettings(sql, game.team_id).gameday === "off") return "drop";
  const room = teamRoom(sql, game.id, now);
  if (!room) return "drop";
  core.storage.kv.put(`gdplace:${noticeId}`, placeKey(game, room));
  core.storage.kv.put(`gdroom:${noticeId}`, room.label?.trim() ?? "");
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(nightMessage(core, game, who.personId, { room })),
    noticeId,
  );
  return "send";
}

/** The games of a waiting games-to-answer DM that still stand: not over, moved, answered or asked of someone else. */
function nudgeReady(
  core: Core,
  noticeId: string,
  discordId: string,
  nowMs: number,
): "send" | "drop" {
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  const [, first = "", startsAt = ""] = NUDGE.exec(noticeId) ?? [];
  const listed = carryAsked(core, noticeId) ?? [{ game_id: first, asked: "" }];
  const rows = listed.flatMap(({ game_id }) => {
    const game = gameForNotice(core, game_id, now)?.game;
    if (!game) return [];
    // A move retires the notice of the old start time; the planner queues a new one.
    if (game_id === first && Number(startsAt) !== game.starts_at) return [];
    const who = memberOf(sql, game.team_id, discordId);
    if (!who) return [];
    const mine = shownAnswers(sql, game.id).find(
      (row) => row.person_id === who.personId,
    );
    if (!wants("nudge", mine?.status)) return [];
    if (!levelSends(reminderLevel(sql, who.personId), "nudge")) return [];
    // A Captain's own nudge stands when the team's schedule is off.
    const by = sentBy(sql, game, who.personId, "nudge");
    if (by && by !== AUTO && cannotContact(sql, by, who.personId)) return [];
    // No row that counts is a game the schedule only listed.
    if ((by ?? AUTO) === AUTO && !gameSettings(sql, game.team_id).nudge)
      return [];
    return [{ game_id, asked: mine?.status ?? "" }];
  });
  core.storage.kv.put(
    shownKey(noticeId),
    rows.map((row) => ({ ...row, place: row.asked })),
  );
  return askedReady(core, noticeId, discordId, nowMs, rows);
}

export const lineupNoticeId = (
  gameId: string,
  startsAt: number,
  userId: string,
) => `game:${gameId}:lineup:${startsAt}:${userId}`;
const LINEUP_ID = /^game:([^:]+):lineup:(\d+):(.+)$/;

export const isToday = (
  game: { time_zone: string; local_date: string },
  now: number,
) =>
  Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(game.time_zone)
    .toPlainDate()
    .toString() === game.local_date;

/** Lineup changed waits this long after the last update, so a run of updates tells each player once. */
export const LINEUP_DEBOUNCE = 300;

/** Lineup changed DMs (design 8.7) to the players an update moved, added or removed; one per player, replaced and held back again while unsent. */
export function queueLineupChanged(
  core: Core,
  gameId: string,
  moved: {
    personId: string;
    before?: PublishedSlot | null;
    after: PublishedSlot | null;
  }[],
  now: number,
): number {
  const sql = core.storage.sql;
  const guildId = guildOf(core);
  const game = findGame(sql, gameId);
  const time = quietTimes(core);
  if (!guildId || !game || !time || !live(game, now)) return 0;
  if (!gameSeasonStarted(sql, game.id)) return 0;
  const team = members(sql, game.team_id);
  const unplaced = (spot: PublishedSlot | null) =>
    !spot || slotKind(spot.slot) === "unplaced";
  // Trailing, never later than a minute before the game, and held to the end of quiet hours
  // (dropped at send time if the game has started by then).
  const at = quietAdjust(
    now + Math.min(LINEUP_DEBOUNCE, Math.max(0, game.starts_at - now - 60)),
    undefined,
    time.timeZone,
    time.team.quietStart,
    time.team.quietEnd,
  );
  let queued = 0;
  for (const change of moved) {
    // Still without a spot: there is nothing new to tell them.
    if (
      change.before !== undefined &&
      unplaced(change.before) &&
      unplaced(change.after)
    )
      continue;
    const who = team.find((m) => m.personId === change.personId);
    if (!who || blocked(sql, who.discordId)) continue;
    if (!levelSends(reminderLevel(sql, who.personId), "lineup")) continue;
    enqueueNotice(core.storage, {
      id: lineupNoticeId(game.id, game.starts_at, who.discordId),
      userId: who.discordId,
      ring: "dm.line",
      startsAt: game.starts_at,
      module: "team",
      replace: true,
      at: at * 1000,
      message: lineupChangedMessage(
        game,
        guildId,
        cardUrl(core, guildId, game.id),
        change.after,
        isToday(game, now),
        lineupRowFor(core, game, change.after?.slot),
      ),
    });
    queued++;
  }
  return queued;
}

/** Before a Lineup changed DM goes: dropped when the game is over, moved or cancelled or the player left; otherwise it says their spot as published now. */
function lineupReady(core: Core, match: RegExpExecArray, nowMs: number) {
  const [noticeId, gameId = "", startsAt, discordId = ""] = match;
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  const open = gameForNotice(core, gameId, now);
  if (!open) return "drop";
  const { game, guildId } = open;
  if (Number(startsAt) !== game.starts_at) return "drop";
  const who = members(sql, game.team_id).find((m) => m.discordId === discordId);
  if (!who) return "drop";
  const spot = publishedSpot(sql, game.id, who.personId);
  if (spot === undefined) return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      lineupChangedMessage(
        game,
        guildId,
        cardUrl(core, guildId, game.id),
        spot,
        isToday(game, now),
        lineupRowFor(core, game, spot?.slot),
      ),
    ),
    noticeId,
  );
  return "send";
}

/** What a queued direct message keeps in `kv`, each key ending with its notice id. */
const KEPT_FOR_NOTICE = [
  "to-answer:",
  "to-answer-shown:",
  "gdroom:",
  "gdplace:",
  "gdat:",
];
/** `kv` key prefix: the ticket stands with the sweater question open again. Ends with the game and the account. */
const SWEATER_ASKING = "sweater-asking:";
/** How often somebody was said to be late: the key ends with the game and the person. */
const LATE_TOLD = "late-told:";
/** Whether somebody was asked which player they are: the key ends with the person. */
export const WHICH_ASKED = "which-asked:";

/**
 * Clears what is kept for a message once its notice is gone (sent, or dropped), and late counts of games that are over.
 * A sent notice is read by `noticeSent` in the same turn it leaves, so nothing is taken from under it.
 */
function pruneKept(core: Core, now: number): void {
  const { sql, kv } = core.storage;
  // A merged ask still has its list under the old id.
  for (const { id } of sql
    .exec<{ id: string }>(
      "SELECT id FROM notices WHERE id GLOB 'game:*:nudge:*'",
    )
    .toArray())
    carryAsked(core, id);
  for (const prefix of KEPT_FOR_NOTICE)
    for (const [key] of [...kv.list({ prefix })])
      if (
        !sql
          .exec("SELECT 1 FROM notices WHERE id = ?", key.slice(prefix.length))
          .toArray().length
      )
        kv.delete(key);
  for (const prefix of [LATE_TOLD, SWEATER_ASKING])
    for (const [key] of [...kv.list({ prefix })]) {
      const game = findGame(sql, key.split(":")[1] ?? "");
      if (!game || game.ends_at <= now) kv.delete(key);
    }
  // Two records were joined, and this one is gone.
  for (const [key] of [...kv.list({ prefix: WHICH_ASKED })])
    if (
      !sql
        .exec(
          "SELECT 1 FROM people WHERE id = ?",
          key.slice(WHICH_ASKED.length),
        )
        .toArray().length
    )
      kv.delete(key);
}

/** Drops what is kept in `kv` about one person, when their records are deleted on request. */
export function forgetKeptFor(core: Core, personId: string): void {
  const { sql, kv } = core.storage;
  forgetSeats(sql, personId);
  kv.delete(WHICH_ASKED + personId);
  const ends = sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()
    .map(({ discord_id }) => `:${discord_id}`);
  for (const prefix of [...KEPT_FOR_NOTICE, SWEATER_ASKING])
    for (const [key] of [...kv.list({ prefix })])
      if (ends.some((end) => key.endsWith(end))) kv.delete(key);
  for (const [key] of [...kv.list({ prefix: LATE_TOLD })])
    if (key.endsWith(`:${personId}`)) kv.delete(key);
}

/** Drops the words of Answered for you DMs that are gone, and what was kept for messages that are gone. */
export function prunePicks(core: Core, now: number): void {
  pruneKept(core, now);
  // Nothing reads a Captain's picks any more.
  for (const [key] of core.storage.kv.list({ prefix: "tm-pick:" }))
    core.storage.kv.delete(key);
  for (const [key] of core.storage.kv.list({ prefix: ANSWERED_FOR }))
    if (
      !core.storage.sql
        .exec(
          "SELECT 1 FROM notices WHERE instr(id, ?) > 0",
          `:answered:${key.slice(ANSWERED_FOR.length)}`,
        )
        .toArray().length
    )
      core.storage.kv.delete(key);
}

export const movedNoticeId = (
  gameId: string,
  startsAt: number,
  reask: boolean,
  userId: string,
) => `game:${gameId}:moved:${startsAt}:${reask ? "r" : "s"}:${userId}`;
export const cancelledNoticeId = (
  gameId: string,
  revision: number,
  userId: string,
) => `game:${gameId}:cancelled:${revision}:${userId}`;

/**
 * The people a game's change tells: In and Maybe as last given, with an account and an
 * unblocked DM; a sub of the game on any level, as the request itself reached them. An answer waiting to be asked again after a date change still counts, so
 * a second move or a cancellation reaches those who have not answered again.
 */
function told(sql: Sql, game: Game): Recipient[] {
  return holders(sql, game).filter((who) => !blocked(sql, who.discordId));
}

/** Who a change concerns whose direct messages are closed. */
export function unreachedIds(sql: Sql, gameId: string): string[] {
  const game = findGame(sql, gameId);
  return game
    ? holders(sql, game)
        .filter((who) => blocked(sql, who.discordId))
        .map((who) => who.discordId)
    : [];
}

function holders(sql: Sql, game: Game): Recipient[] {
  const answers = new Map(
    heldAnswersFor(sql, game.id).map((row) => [row.person_id, row.status]),
  );
  return players(sql, game).filter(
    (who) =>
      ["in", "maybe"].includes(answers.get(who.personId) ?? "") &&
      (!!who.askId || levelSends(reminderLevel(sql, who.personId), "change")),
  );
}

/** The accounts a change of this game messages. */
export function toldIds(sql: Sql, gameId: string): string[] {
  const game = findGame(sql, gameId);
  return game ? told(sql, game).map((who) => who.discordId) : [];
}

/** How many players a change of this game messages, for the line above its save. */
export function toldPlayers(sql: Sql, gameId: string): number {
  const game = findGame(sql, gameId);
  return game ? told(sql, game).length : 0;
}

/**
 * Queues the Moved DM of a game's new start time. The message is rebuilt with the
 * server and the card when it goes out (`noticeReady`); the id holds the new start,
 * so a repeat of the same change adds nothing. Runs in the change's transaction,
 * before a date change marks the answers to be asked again.
 */
export function queueMoved(sql: Sql, gameId: string, reask: boolean): number {
  const game = findGame(sql, gameId);
  if (!game) return 0;
  const to = told(sql, game);
  for (const who of to)
    enqueueNotice(
      { sql },
      {
        id: movedNoticeId(game.id, game.starts_at, reask, who.discordId),
        userId: who.discordId,
        ring: "dm.moved",
        startsAt: game.starts_at,
        module: "team",
        at: HOLD,
        message: movedMessage(game, "", reask),
      },
    );
  return to.length;
}

/** A team DM about a live game needs its server and a started season when it is delivered. */
function gameForNotice(core: Core, gameId: string, now: number) {
  const sql = core.storage.sql;
  const game = findGame(sql, gameId);
  const guildId = guildOf(core);
  return game && guildId && live(game, now) && gameSeasonStarted(sql, game.id)
    ? { game, guildId }
    : null;
}

/**
 * The Moved up DM (queued by the waitlist) goes only while the game is on, to a team member whose
 * DMs are open and whose level hears of changes, and who still plays from that move.
 */
function movedUpReady(
  core: Core,
  noticeId: string,
  match: RegExpExecArray,
  nowMs: number,
): "send" | "drop" {
  const [, gameId = "", at, discordId = ""] = match;
  const sql = core.storage.sql;
  const open = gameForNotice(core, gameId, Math.floor(nowMs / 1000));
  if (!open) return "drop";
  const { game, guildId } = open;
  const who = members(sql, game.team_id).find((m) => m.discordId === discordId);
  const mine = who ? answerOf(sql, game.id, who.personId) : null;
  if (
    !who ||
    blocked(sql, discordId) ||
    !levelSends(reminderLevel(sql, who.personId), "change") ||
    mine?.status !== "in" ||
    mine.wait_seq !== null ||
    mine.moved_up_at !== Number(at)
  )
    return "drop";
  const room = teamRoom(sql, game.id, Math.floor(nowMs / 1000));
  if (!room) return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      movedUpMessage(
        game,
        guildId,
        publishedSpot(sql, game.id, who.personId),
        room,
        orWords(() =>
          yoursPicture(core, game, {
            who: namesOf(sql, [who.personId]).get(who.personId) ?? "",
            number: numberOf(sql, who.personId, game.team_id) || undefined,
            word: "You are in",
          }),
        ),
      ),
    ),
    noticeId,
  );
  return "send";
}

/** The handover DM goes out only while the row still has that version and holder, and the game is open. */
function dutyReady(
  core: Core,
  noticeId: string,
  match: RegExpExecArray,
  nowMs: number,
): "send" | "drop" {
  const [, gameId = "", duty = "", version, discordId = ""] = match;
  const sql = core.storage.sql;
  const open = gameForNotice(core, gameId, Math.floor(nowMs / 1000));
  if (!open) return "drop";
  const { game, guildId } = open;
  const holder = sql
    .exec<{ discord_id: string; person_id: string }>(
      `SELECT p.discord_id, p.person_id FROM game_duties d JOIN profiles p ON p.person_id = d.person_id
         WHERE d.game_id = ? AND d.duty = ? AND d.version = ?`,
      gameId,
      duty,
      Number(version),
    )
    .toArray();
  const has = holder.find((row) => row.discord_id === discordId);
  if (!has || blocked(sql, discordId)) return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      dutyMessage(
        game,
        guildId,
        duty as Duty,
        undefined,
        dutyPicture(core, game, duty as Duty, has.person_id),
      ),
    ),
    noticeId,
  );
  return "send";
}

/** Queues the Cancelled DM, one per player and cancellation (the id holds the game's revision). */
export function queueCancelled(sql: Sql, gameId: string): number {
  const game = findGame(sql, gameId);
  if (!game) return 0;
  const to = told(sql, game);
  for (const who of to)
    enqueueNotice(
      { sql },
      {
        id: cancelledNoticeId(game.id, game.revision, who.discordId),
        userId: who.discordId,
        ring: "dm.cancelled",
        startsAt: game.starts_at,
        module: "team",
        at: HOLD,
        message: cancelledMessage(game, ""),
      },
    );
  return to.length;
}

/** Long enough for a correction to replace the message before it goes. */
const ANSWERED_DELAY_MS = 90_000;
/** Answered for you DMs one person may get for one game in a day: a change and its correction, then one more. */
const ANSWERED_PER_DAY = 3;

/** A sub who has answered for themselves since, or lost the spot, is not told what was said for them. */
function answeredForHolds(sql: Sql, gameId: string, discordId: string) {
  const game = findGame(sql, gameId);
  const personId = sql
    .exec<{ person_id: string | null }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      discordId,
    )
    .toArray()[0]?.person_id;
  if (!game || !personId) return false;
  const mine = answerOf(sql, gameId, personId);
  // After a change of date the moved DM asks them again, and says who noted them.
  if (mine?.reconfirm && mine.status !== "out") return false;
  if (teamMemberIds(sql, game.team_id).includes(personId)) return true;
  return !!guestOf(sql, gameId, personId) && !!mine && mine.set_by !== personId;
}

const ANSWERED_FOR = "answered-for:";
/** `kv` key of what an Answered for you DM says. It leaves the game out, as a merge gives the notice another one. */
const answeredForKey = (noticeId: string) =>
  `${ANSWERED_FOR}${noticeId.slice(noticeId.indexOf(":answered:") + ":answered:".length)}`;

/** The DM is sent or given up: what it says goes with it. */
export function answeredForDone(core: Core, noticeId: string) {
  if (ANSWERED_ID.test(noticeId))
    core.storage.kv.delete(answeredForKey(noticeId));
}

/** Before an Answered for you DM goes: dropped when the game is over or off or the answer is no longer the noted one; otherwise written from the game as it stands. */
function answeredForReady(
  core: Core,
  match: RegExpExecArray,
  nowMs: number,
): "send" | "drop" {
  const [noticeId, gameId = "", discordId = ""] = match;
  const sql = core.storage.sql;
  const open = gameForNotice(core, gameId, Math.floor(nowMs / 1000));
  if (!open || !quietTimes(core) || !answeredForHolds(sql, gameId, discordId)) {
    answeredForDone(core, noticeId);
    return "drop";
  }
  const said = core.storage.kv.get<{ status: Answer; by: AnsweredBy }>(
    answeredForKey(noticeId),
  );
  if (!said) return "send";
  const { game, guildId } = open;
  const who = players(sql, game).find((m) => m.discordId === discordId);
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      answeredForMessage(
        game,
        guildId,
        said.status,
        said.by,
        who && !who.askId
          ? undefined
          : guestOf(
              sql,
              gameId,
              who?.personId ??
                sql
                  .exec<{ person_id: string }>(
                    "SELECT person_id FROM profiles WHERE discord_id = ?",
                    discordId,
                  )
                  .toArray()[0]?.person_id ??
                "",
            ),
        who && waitlistPlace(sql, gameId, who.personId),
      ),
    ),
    noticeId,
  );
  return "send";
}

/**
 * The Answered for you DM (design 8.7): to a player with an account on level All or Game day only, never to a blocked one.
 * A sub of the game gets it on any level, as the request itself reached them.
 */
export function queueAnsweredFor(
  core: Core,
  gameId: string,
  personId: string,
  status: Answer,
  by: AnsweredBy,
  now: number,
): boolean {
  const sql = core.storage.sql;
  const guildId = guildOf(core);
  const game = findGame(sql, gameId);
  if (!guildId || !game) return false;
  if (!quietTimes(core) || !gameSeasonStarted(sql, game.id)) return false;
  const member = members(sql, game.team_id).find(
    (m) => m.personId === personId,
  );
  const guest = member ? undefined : guestOf(sql, game.id, personId);
  const who = member ?? guest;
  if (!who || blocked(sql, who.discordId)) return false;
  if (member && !levelSends(reminderLevel(sql, personId), "gameday"))
    return false;
  // One waiting message per game and person, holding the latest answer. Only a new one counts.
  // Each gets its own id: a send in flight cannot take the next one with it, nor can Discord read it as a repeat.
  const waiting = sql
    .exec<{ id: string }>(
      // Not LIKE: a Durable Object refuses a pattern as long as a game's id makes it.
      "DELETE FROM notices WHERE user_id = ?1 AND substr(id, 1, length(?2)) = ?2 RETURNING id",
      who.discordId,
      `game:${gameId}:answered:`,
    )
    .toArray();
  for (const old of waiting) answeredForDone(core, old.id);
  if (!waiting.length) {
    const key = `answered-sends:${gameId}:${who.discordId}`;
    const recent = (core.storage.kv.get<number[]>(key) ?? []).filter(
      (at) => at > now - 86_400,
    );
    if (recent.length >= ANSWERED_PER_DAY) return false;
    core.storage.kv.put(key, [...recent, now]);
  }
  const id = `game:${gameId}:answered:${crypto.randomUUID()}:${who.discordId}`;
  enqueueNotice(core.storage, {
    id,
    userId: who.discordId,
    ring: "dm.answeredFor",
    startsAt: game.starts_at,
    module: "team",
    message: answeredForMessage(
      game,
      guildId,
      status,
      by,
      guest,
      waitlistPlace(sql, game.id, personId),
    ),
    at: Date.now() + ANSWERED_DELAY_MS,
  });
  core.storage.kv.put(answeredForKey(id), { status, by });
  return true;
}

const gameDayEditId = (gameId: string, discordId: string) =>
  `game:${gameId}:gdedit:${discordId}`;
/** Wait this long after a change before editing, so a burst of changes is one edit. */
const EDIT_DEBOUNCE_MS = 20_000;

/** A game-day DM reached a person or was edited. Recheck this delivery after
 * Discord acknowledges it, since the assignment can change during a send. */
export function recordGameDayDm(
  core: Core,
  noticeId: string,
  userId: string,
  sent: { channelId: string; messageId: string },
) {
  const sql = core.storage.sql;
  recordChange(core, noticeId, userId, sent);
  if (NUDGE.test(noticeId)) return recordAsked(core, noticeId, userId, sent);
  const edit = GAME_DAY_EDIT.exec(noticeId);
  const day = edit ?? GAME_DAY_ID.exec(noticeId);
  const gameId = day?.[1];
  if (!gameId) return;
  const place = core.storage.kv.get<string>(`gdplace:${noticeId}`) ?? "";
  core.storage.kv.delete(`gdplace:${noticeId}`);
  const room = core.storage.kv.get<string>(`gdroom:${noticeId}`) ?? "";
  core.storage.kv.delete(`gdroom:${noticeId}`);
  if (edit) {
    // Queued again while this one was on its way: what marked the ticket for it stays.
    const again = sql
      .exec("SELECT 1 FROM notices WHERE id = ?", noticeId)
      .toArray().length;
    // The start the edit was built with, so a later move queues another edit.
    const at = core.storage.kv.get<number>(`gdat:${noticeId}`);
    core.storage.kv.delete(`gdat:${noticeId}`);
    sql.exec(
      "UPDATE person_messages SET place = IIF(?, place, ?), room = ?, starts_at = COALESCE(?, starts_at) WHERE kind = 'night' AND game_id = ? AND user_id = ?",
      again,
      place,
      room,
      at ?? null,
      gameId,
      userId,
    );
  } else {
    const game = findGame(sql, gameId);
    if (!game) return;
    sql.exec(
      `INSERT INTO person_messages (kind, game_id, user_id, channel_id, message_id, place, starts_at, room) VALUES ('night', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(kind, game_id, user_id) DO UPDATE SET channel_id = excluded.channel_id, message_id = excluded.message_id, place = excluded.place, starts_at = excluded.starts_at, room = excluded.room, closed = 0`,
      game.id,
      userId,
      sent.channelId,
      sent.messageId,
      place,
      Number(day?.[2]) || game.starts_at,
      room,
    );
  }
  queueGameDayEdits(sql, gameId, userId);
}

const askingKey = (gameId: string, userId: string) =>
  `${SWEATER_ASKING}${gameId}:${userId}`;

/**
 * A DM redrawn in the answer to a press. No file goes with that answer, so a game-day ticket whose picture would now say
 * something else loses it and gets it back in an edit. `asking` is kept for the edits that follow.
 */
export function redrawnTicket(
  core: Core,
  gameId: string,
  userId: string,
  message: Message,
  pressed: unknown,
  asking = false,
): Message {
  const { sql, kv } = core.storage;
  if (asking) kv.put(askingKey(gameId, userId), true);
  else kv.delete(askingKey(gameId, userId));
  const data = redrawn(message, pressed);
  if (message.pictures && !data.components?.some(({ type }) => type === 12)) {
    // The edit goes only to a ticket that shows another time or place, so this one is marked as one.
    sql.exec(
      "UPDATE person_messages SET place = '' WHERE kind = 'night' AND game_id = ? AND user_id = ?",
      gameId,
      userId,
    );
    // Only the edit: `queueGameDayEdits` would also tell him a new room again where the last edit never landed.
    enqueueNightEdit(sql, gameId, userId, Date.now() + EDIT_DEBOUNCE_MS);
  }
  return data;
}

/** Where an edit of a sent game-day DM goes; undefined for any other notice. */
export function gameDayEditTarget(core: Core, noticeId: string) {
  const answers = ANSWERS_EDIT.exec(noticeId);
  if (answers) {
    // A message whose games a newer one took has no row left; it is in the same DM.
    const sent = core.storage.sql
      .exec<{ channel_id: string }>(
        `SELECT channel_id FROM person_messages WHERE kind = 'answer' AND message_id = ?1 AND user_id = ?2
         UNION ALL SELECT channel_id FROM dm_channels WHERE user_id = ?2 AND channel_id IS NOT NULL`,
        answers[1] ?? "",
        answers[2] ?? "",
      )
      .toArray()[0];
    return sent
      ? { channelId: sent.channel_id, messageId: answers[1] ?? "" }
      : ("drop" as const);
  }
  const edit = GAME_DAY_EDIT.exec(noticeId);
  if (!edit) return changeEditTarget(core, noticeId);
  const row = core.storage.sql
    .exec<{ channel_id: string; message_id: string }>(
      "SELECT channel_id, message_id FROM person_messages WHERE kind = 'night' AND game_id = ? AND user_id = ?",
      edit[1] ?? "",
      edit[2] ?? "",
    )
    .toArray()[0];
  return row
    ? { channelId: row.channel_id, messageId: row.message_id }
    : ("drop" as const);
}

/**
 * The time, rink or locker room of a game changed: each person whose game-day DM shows another time or place gets one edit
 * queued. The same id again rewrites the one waiting edit, so a burst of changes is a single edit with the last value.
 */
export function queueGameDayEdits(sql: Sql, gameId: string, onlyUser?: string) {
  // A league import on the timer reaches this too.
  if (!messagesInstalled(sql)) return;
  const game = findGame(sql, gameId);
  if (game?.status !== "scheduled") return;
  const room = teamRoom(sql, gameId, Math.floor(Date.now() / 1000));
  if (!room) return;
  const place = placeKey(game, room);
  const label = room.label?.trim() ?? "";
  for (const row of sql
    .exec<{ user_id: string; room: string }>(
      "SELECT user_id, room FROM person_messages WHERE kind = 'night' AND game_id = ? AND (place != ? OR starts_at != ?) AND (?4 IS NULL OR user_id = ?4)",
      gameId,
      place,
      game.starts_at,
      onlyUser ?? null,
    )
    .toArray()) {
    enqueueNightEdit(sql, gameId, row.user_id, Date.now() + EDIT_DEBOUNCE_MS);
    // An edit makes no sound, so another room than the one he was told is also a new message.
    if (row.room && label && row.room !== label)
      enqueueNotice(
        { sql },
        {
          id: `game:${gameId}:newroom:${encodeURIComponent(row.room)}:${row.user_id}`,
          userId: row.user_id,
          ring: "dm.newRoom",
          startsAt: game.starts_at,
          module: "team",
          replace: true,
          at: Date.now() + EDIT_DEBOUNCE_MS,
          // Rebuilt from the stored game just before it goes (`noticeReady`).
          message: {} as Message,
        },
      );
  }
}

const enqueueNightEdit = (
  sql: Sql,
  gameId: string,
  userId: string,
  at: number,
) =>
  enqueueNotice(
    { sql },
    {
      id: gameDayEditId(gameId, userId),
      userId,
      ring: "dm.night",
      startsAt: null,
      module: "team",
      replace: true,
      at,
      // Rebuilt from the stored game just before the edit (`noticeReady`).
      message: {} as Message,
    },
  );

const NEW_ROOM = /^game:([^:]+):newroom:([^:]*):(.+)$/;

/** Goes to a player who is still in and whose room is still another one. */
function newRoomReady(
  core: Core,
  noticeId: string,
  [, gameId = "", was = "", discordId = ""]: RegExpExecArray,
  nowMs: number,
): "send" | "drop" {
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  const open = gameForNotice(core, gameId, now);
  if (!open) return "drop";
  const { game } = open;
  const label = teamRoom(sql, game.id, now)?.label?.trim() ?? "";
  const old = decodeURIComponent(was);
  const who = members(sql, game.team_id).find((m) => m.discordId === discordId);
  if (!label || label === old || !who || blocked(sql, discordId)) return "drop";
  const mine = shownAnswers(sql, game.id).find(
    (row) => row.person_id === who.personId,
  );
  if (mine?.status !== "in") return "drop";
  if (!levelSends(reminderLevel(sql, who.personId), "gameday")) return "drop";
  if (gameSettings(sql, game.team_id).gameday === "off") return "drop";
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(newRoomMessage(core, game, label, old)),
    noticeId,
  );
  return "send";
}

function gameDayEditReady(
  core: Core,
  [, gameId = "", discordId = ""]: RegExpExecArray,
  nowMs: number,
): "send" | "drop" {
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  const game = findGame(sql, gameId);
  const guildId = guildOf(core);
  if (!game || !guildId || game.status !== "scheduled" || now >= game.ends_at)
    return "drop";
  const sent = sql
    .exec<{ place: string; starts_at: number; message_id: string }>(
      "SELECT place, starts_at, message_id FROM person_messages WHERE kind = 'night' AND game_id = ? AND user_id = ?",
      gameId,
      discordId,
    )
    .toArray()[0];
  const room = teamRoom(sql, gameId, now);
  if (!room) return "drop";
  const place = placeKey(game, room);
  // At puck drop the buttons go, whatever else the team has since chosen.
  const started = now >= game.starts_at;
  if (
    !sent ||
    (!started && sent.starts_at === game.starts_at && sent.place === place)
  )
    return "drop";
  const who = members(sql, game.team_id).find((m) => m.discordId === discordId);
  if (!who) return "drop";
  // The edit follows the rules of the DM it edits.
  if (blocked(sql, discordId)) return "drop";
  if (
    !started &&
    (!levelSends(reminderLevel(sql, who.personId), "gameday") ||
      gameSettings(sql, game.team_id).gameday === "off")
  )
    return "drop";
  const mine =
    shownAnswers(sql, game.id).find((row) => row.person_id === who.personId) ??
    null;
  const noticeId = gameDayEditId(gameId, discordId);
  core.storage.kv.put(`gdplace:${noticeId}`, place);
  core.storage.kv.put(`gdat:${noticeId}`, game.starts_at);
  core.storage.kv.put(`gdroom:${noticeId}`, room.label?.trim() ?? "");
  sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(
      keepDmOffer(
        nightMessage(core, game, who.personId, {
          mine,
          now,
          room,
          asking: !!core.storage.kv.get(askingKey(gameId, discordId)),
        }),
        core.storage,
        guildId,
        discordId,
        sent.message_id,
      ),
    ),
    noticeId,
  );
  return "send";
}

onGameMerged(
  "nudges",
  (sql, from, to) => {
    sql.exec(
      "UPDATE OR IGNORE nudges SET game_id = ? WHERE game_id = ?",
      to,
      from,
    );
    sql.exec("DELETE FROM nudges WHERE game_id = ?", from);
  },
  { tables: ["nudges"] },
);
// Refresh inherited buttons and links even if the time and place did not change.
// Where both games sent a DM to one person, the survivor's message stays.
onGameMerged(
  "person_messages",
  (sql, from, to) => {
    sql.exec(
      "UPDATE OR IGNORE person_messages SET game_id = ?, place = CASE kind WHEN 'night' THEN '' ELSE place END WHERE game_id = ?",
      to,
      from,
    );
    sql.exec("DELETE FROM person_messages WHERE game_id = ?", from);
  },
  { tables: ["person_messages"] },
);
onGameMerged(
  "clip_sends",
  (sql, from, to) => {
    sql.exec("UPDATE clip_sends SET game_id = ? WHERE game_id = ?", to, from);
  },
  { tables: ["clip_sends"] },
);
// Queued messages for the absorbed game are renamed to the survivor's id; where that id is already queued, the survivor's stays.
onGameMerged("notices", (sql, from, to) => {
  for (const prefix of ["game", "lineup", "ca"]) {
    sql.exec(
      "UPDATE OR IGNORE notices SET id = ?1 || substr(id, ?2) WHERE substr(id, 1, length(?3)) = ?3",
      `${prefix}:${to}`,
      prefix.length + from.length + 2,
      `${prefix}:${from}:`,
    );
    sql.exec(
      "DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1",
      `${prefix}:${from}:`,
    );
  }
  // A list of games is kept outside SQL, out of reach here: each waiting ask is marked, and `carryAsked` follows the mark.
  sql.exec(
    "UPDATE notices SET message = json_set(message, '$.merged', json_insert(COALESCE(json_extract(message, '$.merged'), json('[]')), '$[#]', json_array(?1, ?2))) WHERE id GLOB 'game:*:nudge:*'",
    from,
    to,
  );
});

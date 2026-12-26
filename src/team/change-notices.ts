/**
 * A game moved or cancelled, after the direct message is queued: the message a
 * later change edits, the line in the channel for those it did not reach, the
 * old message of a postponed game with its new date, and a press from before
 * the move.
 */
import { Temporal } from "@js-temporal/polyfill";
import { clock } from "../core/game-clock";
import type { Core } from "../core/module";
import { gameRinkPath, rinkGuideFor } from "../core/rink-guides";
import { DiscordError, discordRequest } from "../discord";
import { press, sentence } from "../discord/parts";
import { rung } from "../discord/rings";
import { webUrl } from "../discord-layout";
import { crestPicture } from "../pictures/game";
import type { Message } from "../protocol";
import { type Answer, answerOf } from "./availability";
import { type CardGame, opponentImage } from "./card";
import { type MovedLine, movedManyMessage } from "./dm-messages";
import { findGame, messagesInstalled, players } from "./nudges";
import { changeLine, movedWords, offWords } from "./ticket/changed";
import { gameWords } from "./ticket/week";

type Sql = Pick<SqlStorage, "exec">;
type Sent = { channelId: string; messageId: string };
const guildOf = (core: Core) => core.storage.kv.get<string>("guild-id");

/** A change within this long of the last one that rang edits its message. */
export const EDIT_WITHIN_MS = 30 * 60_000;

const CHANGE_ID = /^game:([^:]+):(?:moved|cancelled):/;
/** When an old message was first to be pointed at its new date, in ms. */
const OLD = "changeold:";
/** The games a queued several-games message names. */
const MANY = "change-games:";

type Row = { game_id: string; channel_id: string; message_id: string };

const rows = (sql: Sql, userId: string): (Row & { asked: string })[] =>
  messagesInstalled(sql)
    ? sql
        .exec<Row & { asked: string }>(
          "SELECT game_id, channel_id, message_id, asked FROM person_messages WHERE kind = 'change' AND user_id = ?",
          userId,
        )
        .toArray()
    : [];

/** The message of a change that rang this person within the half hour, for this game. */
function recent(sql: Sql, userId: string, gameIds: string[], nowMs: number) {
  return rows(sql, userId)
    .filter(
      (row) =>
        gameIds.includes(row.game_id) &&
        nowMs - Number(row.asked) < EDIT_WITHIN_MS,
    )
    .sort((a, b) => Number(b.asked) - Number(a.asked))[0];
}

/** Every game one direct message speaks of. */
export const gamesOfMessage = (sql: Sql, userId: string, messageId: string) =>
  rows(sql, userId)
    .filter((row) => row.message_id === messageId)
    .map((row) => row.game_id);

export const forgetManyGames = (core: Core, noticeId: string) =>
  core.storage.kv.delete(MANY + noticeId);

export const keepManyGames = (
  core: Core,
  noticeId: string,
  gameIds: string[],
) => core.storage.kv.put(MANY + noticeId, gameIds);

const namedBy = (core: Core, noticeId: string): string[] => {
  const one = CHANGE_ID.exec(noticeId)?.[1];
  if (!one) return [];
  return core.storage.kv.get<string[]>(MANY + noticeId) ?? [one];
};

/** Where a change message goes instead of ringing again. */
export function changeEditTarget(core: Core, noticeId: string) {
  const games = namedBy(core, noticeId);
  if (!games.length) return;
  const userId = noticeId.slice(noticeId.lastIndexOf(":") + 1);
  const { sql } = core.storage;
  // Closed messages take no edit either.
  const closed = sql
    .exec(
      "SELECT 1 FROM dm_channels WHERE user_id = ? AND blocked_at IS NOT NULL",
      userId,
    )
    .toArray().length;
  const row = closed ? undefined : recent(sql, userId, games, Date.now());
  return row && { channelId: row.channel_id, messageId: row.message_id };
}

/**
 * A change message is out. `asked` keeps the moment it rang: an edit does not
 * ring, so it keeps the time of the message it edited.
 */
export function recordChange(
  core: Core,
  noticeId: string,
  userId: string,
  { channelId, messageId }: Sent,
) {
  const games = namedBy(core, noticeId);
  const { sql } = core.storage;
  if (!games.length || !messagesInstalled(sql)) return;
  const rang =
    rows(sql, userId).find((row) => row.message_id === messageId)?.asked ??
    String(Date.now());
  for (const gameId of new Set([
    ...games,
    ...gamesOfMessage(sql, userId, messageId),
  ])) {
    const game = findGame(sql, gameId);
    if (!game) continue;
    sql.exec(
      "INSERT OR REPLACE INTO person_messages (kind, game_id, user_id, channel_id, message_id, asked, starts_at) VALUES ('change', ?, ?, ?, ?, ?, ?)",
      gameId,
      userId,
      channelId,
      messageId,
      rang,
      game.starts_at,
    );
  }
  forgetManyGames(core, noticeId);
}

const previousStart = (sql: Sql, gameId: string) =>
  sql
    .exec<{ previous_starts_at: number | null }>(
      "SELECT previous_starts_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0]?.previous_starts_at;

/** Where the game was, when the last thing that changed of its time and place is its rink. */
export function rinkJustChanged(sql: Sql, game: Pick<CardGame, "id" | "rink">) {
  const last = sql
    .exec<{ field: string; before: string | null; after: string | null }>(
      "SELECT field, before, after FROM game_changes WHERE game_id = ? AND field IN ('time','rink') ORDER BY id DESC LIMIT 1",
      game.id,
    )
    .toArray()[0];
  return last?.field === "rink" && last.after === game.rink
    ? (last.before ?? undefined)
    : undefined;
}

/** The several-games message as its games stand now, for a change or a press that edits it. */
export function severalChanged(
  core: Core,
  discordId: string,
  personId: string,
  gameIds: string[],
): Message | undefined {
  const { sql } = core.storage;
  const guildId = guildOf(core);
  if (!guildId || new Set(gameIds).size < 2) return;
  const lines: MovedLine[] = [];
  for (const id of new Set(gameIds)) {
    const game = findGame(sql, id);
    // A sub for one of them, or a player who left one team, reads only his own.
    if (
      !game ||
      game.archived_at ||
      !players(sql, game).some(
        (who) => who.discordId === discordId && who.personId === personId,
      )
    )
      continue;
    const mine = answerOf(sql, id, personId);
    const was = previousStart(sql, id) ?? game.starts_at;
    lines.push({
      game,
      was,
      to: game.starts_at,
      thumb: opponentImage(core, game)[0],
      crest: crestPicture(core, game),
      status: mine?.status,
      dated: !!mine?.reconfirm,
    });
  }
  if (lines.length < 2) return;
  lines.sort((a, b) => a.game.starts_at - b.game.starts_at);
  return movedManyMessage(guildId, lines);
}

/* ==== a press from before the move ==== */

/** When the pressed message last changed, in seconds; 0 where Discord did not say. */
export function shownAt(
  message: { timestamp?: string; edited_timestamp?: string | null } | undefined,
) {
  const at = Date.parse(message?.edited_timestamp ?? message?.timestamp ?? "");
  return Number.isFinite(at) ? Math.floor(at / 1000) : 0;
}

/** A press on a message drawn before the game moved: whether it went to another date. */
export function pressedBeforeMove(
  sql: Sql,
  gameId: string,
  seen: number,
): { game: CardGame; dated: boolean } | undefined {
  const moved = sql
    .exec<{
      moved_at: number | null;
      previous_starts_at: number | null;
      time_zone: string;
      local_date: string;
    }>(
      "SELECT moved_at, previous_starts_at, time_zone, local_date FROM games WHERE id = ? AND status = 'scheduled'",
      gameId,
    )
    .toArray()[0];
  if (!seen || !moved?.moved_at || seen >= moved.moved_at) return;
  if (moved.previous_starts_at == null) return;
  const game = findGame(sql, gameId);
  if (!game) return;
  const before = Temporal.Instant.fromEpochMilliseconds(
    moved.previous_starts_at * 1000,
  )
    .toZonedDateTimeISO(moved.time_zone)
    .toPlainDate()
    .toString();
  return { game, dated: before !== moved.local_date };
}

/** The private answer of a press from before the move. */
export function movedUnderThumb(
  sql: Sql,
  game: CardGame,
  dated: boolean,
  answered: Answer | undefined,
  to: (action: string) => string,
  guildId: string,
): Message {
  const was = previousStart(sql, game.id);
  if (dated || !answered)
    return sentence({
      mark: "game_moved",
      say: movedWords(game, was),
      note: "In or out?",
      buttons: [
        [
          press("in", to("in")),
          press("maybe", to("maybe")),
          press("out", to("out")),
        ],
      ],
    });
  const word = { in: "in", maybe: "maybe", out: "out" }[answered];
  const day = gameWords(game).split(" ")[0];
  const change = press(
    answered === "out" ? "in" : "drop",
    to(answered === "out" ? "in" : "out"),
  );
  return sentence({
    mark: `answer_${answered}`,
    say: `You are ${word} for ${clock(game.starts_at, game.time_zone)}. ${day} was ${clock(was ?? game.starts_at, game.time_zone)} until now`,
    note: `You are ${word} until you say otherwise`,
    buttons: [
      rinkGuideFor(game.rink)
        ? [change, press("guide", webUrl(gameRinkPath(game.id), guildId))]
        : [change],
    ],
  });
}

/* ==== the channel ==== */

const DUE = "due";
/**
 * The line is on its way to Discord. A change that lands meanwhile writes over
 * this, and is kept: only a row still saying it is closed.
 */
const SENDING = "sending";
/** The game is back on: a line saying otherwise goes. */
const TAKEN_BACK = "back";

type Line = {
  game_id: string;
  channel_id: string;
  message_id: string;
  /** For a line, whether it is still to be said; for an old message, its words. */
  place: string;
  /** When to try again after a failure, in ms; empty otherwise. */
  asked: string;
};

const lines = (sql: Sql, kind: "line" | "old") =>
  messagesInstalled(sql)
    ? sql
        .exec<Line>(
          "SELECT game_id, channel_id, message_id, place, asked FROM person_messages WHERE kind = ? AND user_id = '' ORDER BY game_id",
          kind,
        )
        .toArray()
    : [];

/** With `place`, only a row that still says it: a newer change stays. */
const forget = (
  sql: Sql,
  kind: "line" | "old",
  gameId: string,
  place?: string,
) =>
  sql.exec(
    "DELETE FROM person_messages WHERE kind = ?1 AND game_id = ?2 AND user_id = '' AND (?3 IS NULL OR place = ?3)",
    kind,
    gameId,
    place ?? null,
  );

const keep = (
  sql: Sql,
  kind: "line" | "old",
  gameId: string,
  set: Partial<Omit<Line, "game_id">>,
) =>
  sql.exec(
    "UPDATE person_messages SET channel_id = COALESCE(?, channel_id), message_id = COALESCE(?, message_id), place = COALESCE(?, place), asked = COALESCE(?, asked) WHERE kind = ? AND game_id = ? AND user_id = ''",
    set.channel_id ?? null,
    set.message_id ?? null,
    set.place ?? null,
    set.asked ?? null,
    kind,
    gameId,
  );

const start = (
  sql: Sql,
  kind: "line" | "old",
  gameId: string,
  channelId: string,
  messageId: string,
  place: string,
) =>
  sql.exec(
    "INSERT INTO person_messages (kind, game_id, user_id, channel_id, message_id, place, starts_at) SELECT ?, id, '', ?, ?, ?, starts_at FROM games WHERE id = ? ON CONFLICT(kind, game_id, user_id) DO UPDATE SET place = excluded.place, starts_at = excluded.starts_at, asked = ''",
    kind,
    channelId,
    messageId,
    place,
    gameId,
  );

/** A game changed and its players are messaged: the channel may owe a line for those not reached. */
export function lineDue(sql: Sql, gameId: string) {
  if (messagesInstalled(sql)) start(sql, "line", gameId, "", "", DUE);
}

/** The game is on again. */
export function lineTakenBack(sql: Sql, gameId: string) {
  if (messagesInstalled(sql)) keep(sql, "line", gameId, { place: TAKEN_BACK });
}

const card = (sql: Sql, gameId: string) =>
  sql
    .exec<{ channel_id: string; message_id: string | null }>(
      "SELECT channel_id, message_id FROM posts WHERE module = 'team' AND id = ?",
      `game:${gameId}:card`,
    )
    .toArray()[0];

/**
 * A postponed game has its new date: the ticket goes out as a new message, which
 * rings the team, and the old one says what it was and points at it.
 */
export function newDate(sql: Sql, gameId: string, say: string) {
  const post = card(sql, gameId);
  if (!post?.message_id || !messagesInstalled(sql)) return;
  forget(sql, "old", gameId);
  start(sql, "old", gameId, post.channel_id, post.message_id, say);
  forget(sql, "line", gameId);
  sql.exec(
    "UPDATE posts SET message_id = NULL, generation = 0, published_revision = -1, attempts = 0, next_attempt = 0, active = 1, last_error = NULL WHERE module = 'team' AND id = ?",
    `game:${gameId}:card`,
  );
}

/** Until the evening is over: 4 in the morning after the game's day. */
const lineGone = (game: CardGame) =>
  Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
    .toZonedDateTimeISO(game.time_zone)
    .subtract({ hours: 4 })
    .add({ days: 1 })
    .withPlainTime({ hour: 4 }).epochMilliseconds;

const queued = (sql: Sql, gameId: string) =>
  sql
    .exec(
      "SELECT 1 FROM notices WHERE substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2 LIMIT 1",
      `game:${gameId}:moved:`,
      `game:${gameId}:cancelled:`,
    )
    .toArray().length > 0;

/** When the channel next needs the alarm. */
export function changeWake(sql: Sql, nowMs = Date.now()): number | null {
  const times: number[] = [];
  for (const line of lines(sql, "line")) {
    const game = findGame(sql, line.game_id);
    if (line.asked) times.push(Number(line.asked));
    else if (!game || line.place === TAKEN_BACK) times.push(nowMs);
    else if (line.place === DUE || line.place === SENDING)
      times.push(queued(sql, line.game_id) ? nowMs + 60_000 : nowMs);
    else times.push(lineGone(game));
  }
  for (const old of lines(sql, "old"))
    times.push(
      old.asked
        ? Number(old.asked)
        : card(sql, old.game_id)?.message_id
          ? nowMs
          : nowMs + 60_000,
    );
  return times.length ? Math.min(...times) : null;
}

/** How long an old message is tried before it is left as it is. */
const OLD_FOR_MS = 24 * 60 * 60_000;

/** Says, edits and removes the lines, and points an old message at the new date. */
export async function changeTick(
  core: Core,
  unreached: (sql: Sql, gameId: string) => string[],
  nowMs = Date.now(),
) {
  const { sql, kv } = core.storage;
  const token = core.env?.DISCORD_BOT_TOKEN;
  const guildId = guildOf(core);
  // Refused for good: the message or the right to it is gone, or its words are not taken.
  const refused = (error: unknown) =>
    error instanceof DiscordError && [400, 403, 404].includes(error.status);
  const later = String(nowMs + 60_000);
  const at = (row: { channel_id: string; message_id: string }) =>
    `/channels/${row.channel_id}/messages/${row.message_id}`;
  for (const old of lines(sql, "old")) {
    const key = OLD + old.message_id;
    const since = kv.get<number>(key) ?? nowMs;
    kv.put(key, since);
    const done = () => {
      // A game postponed again meanwhile has a newer old message: it stays.
      sql.exec(
        "DELETE FROM person_messages WHERE kind = 'old' AND game_id = ? AND user_id = '' AND message_id = ?",
        old.game_id,
        old.message_id,
      );
      kv.delete(key);
    };
    if (nowMs - since >= OLD_FOR_MS) {
      done();
      continue;
    }
    if (Number(old.asked) > nowMs) continue;
    const next = card(sql, old.game_id);
    // The new message goes first, so that the old one has somewhere to point.
    if (!next?.message_id || !guildId) continue;
    const url = `https://discord.com/channels/${guildId}/${next.channel_id}/${next.message_id}`;
    try {
      await discordRequest(
        "PATCH",
        at(old),
        {
          ...sentence({
            say: old.place,
            buttons: [[press("down", url, { label: "The new date" })]],
          }),
          attachments: [],
        },
        token,
      );
      done();
    } catch (error) {
      if (refused(error)) done();
      else keep(sql, "old", old.game_id, { asked: later });
    }
  }
  for (const line of lines(sql, "line")) {
    const id = line.game_id;
    if (Number(line.asked) > nowMs) continue;
    const game = findGame(sql, id);
    if (!game || line.place === TAKEN_BACK || nowMs >= lineGone(game)) {
      try {
        if (line.message_id)
          await discordRequest("DELETE", at(line), undefined, token);
      } catch (error) {
        if (!refused(error)) {
          keep(sql, "line", id, { asked: later });
          continue;
        }
      }
      // A change while it was deleted is said in a new line.
      keep(sql, "line", id, { message_id: "" });
      forget(sql, "line", id, line.place);
      continue;
    }
    // Sending after a restart is sent again; the nonce keeps it one line.
    if ((line.place !== DUE && line.place !== SENDING) || queued(sql, id))
      continue;
    const ids = unreached(sql, id);
    const post = card(sql, id);
    if (!ids.length || !post?.message_id) {
      // A line already there is left to the end of the evening.
      if (line.message_id) keep(sql, "line", id, { place: "", asked: "" });
      else forget(sql, "line", id);
      continue;
    }
    const said = changeLine(
      game.status === "scheduled"
        ? movedWords(game, previousStart(sql, id), rinkJustChanged(sql, game))
        : offWords(game, Math.floor(nowMs / 1000)),
      ids,
    );
    keep(sql, "line", id, { place: SENDING, asked: "" });
    const still = () =>
      lines(sql, "line").some((x) => x.game_id === id && x.place === SENDING);
    try {
      if (line.message_id) {
        await discordRequest("PATCH", at(line), said, token);
      } else {
        const sent = await discordRequest<{ id: string }>(
          "POST",
          `/channels/${post.channel_id}/messages`,
          rung(
            "change.unreached",
            {
              ...said,
              message_reference: {
                message_id: post.message_id,
                fail_if_not_exists: false,
              },
              nonce: `line:${post.message_id}`.slice(0, 25),
              enforce_nonce: true,
            },
            { parse: [], users: ids },
          ),
          token,
        );
        keep(sql, "line", id, {
          channel_id: post.channel_id,
          message_id: sent?.id ?? "",
        });
      }
      if (still()) keep(sql, "line", id, { place: "" });
    } catch (error) {
      if (refused(error)) {
        // A message that is gone is said anew if a change is waiting.
        keep(sql, "line", id, { message_id: "" });
        forget(sql, "line", id, SENDING);
      } else if (still()) keep(sql, "line", id, { place: DUE, asked: later });
    }
  }
}

import { alreadyAsking, CA_ONLY, SPOT_TAKEN } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { quietSpan } from "../core/quiet-hours";
import { InputError } from "../errors";
import { nameOf } from "../people/facts";
import type { Message } from "../protocol";
import { type Answerer, answer, answersOpen } from "./availability";
import { cannotContact } from "./contact";
import { checkAnswerIn } from "./eligibility";
import { tableExists } from "./games";
import { onGameMerged } from "./league/game-merged";
import { teamMembership } from "./league/matching";
import { playerPrefs, subPositionAllowed } from "./player-prefs";
import type { quietTimes } from "./posts";
import { dmBlocked } from "./profile";
import { levelSends, reminderLevel } from "./reminders";
import { usesPositions } from "./smartmatch/method";
import { captainPrefix, queueCaptain } from "./sub-seat";
import { opponentMembers, subCandidates, teamSubs } from "./subs";
import { awayAt } from "./time-away";
import { ASK_STOP_BEFORE, askStep, QUIET_ASK_BEFORE } from "./timing";
import { benchCount } from "./waitlist";

export { acceptedSpot } from "./sub-seat";

type Sql = SqlStorage;
type Who = Pick<Answerer, "personId" | "rank">;
/** The server's zone and quiet hours, from `quietTimes(core)`. */
export type Quiet = NonNullable<ReturnType<typeof quietTimes>>;
export type AskMode = "all" | "order";
export type AskState = "asking" | "filled" | "stopped" | "ended";

export type SubAsk = {
  id: string;
  gameId: string;
  kind: "skater" | "goalie";
  position: string | null;
  mode: AskMode;
  state: AskState;
  startedBy: string;
  startedAt: number;
  endedAt: number | null;
};

export type AskStatus = {
  askId: string;
  kind: "skater" | "goalie";
  position: string | null;
  /** People asked so far, of everyone chosen. */
  asked: number;
  of: number;
  /** The person being asked now, in order mode. */
  current: { personId: string; until: number } | null;
  state: AskState;
};

type AskRow = {
  id: string;
  game_id: string;
  kind: "skater" | "goalie";
  position: string | null;
  mode: AskMode;
  state: AskState;
  started_by: string;
  started_at: number;
  ended_at: number | null;
  reopened?: number | null;
  /** Empty once a newer ask took over the asker's message. */
  captain_message?: string | null;
};
type GameRow = {
  id: string;
  team_id: string;
  starts_at: number;
  status: string;
  archived_at: number | null;
};

const POSITIONS = ["C", "W", "D", "G"];

const toAsk = (row: AskRow): SubAsk => ({
  id: row.id,
  gameId: row.game_id,
  kind: row.kind,
  position: row.position,
  mode: row.mode,
  state: row.state,
  startedBy: row.started_by,
  startedAt: row.started_at,
  endedAt: row.ended_at,
});

const askRow = (sql: Sql, askId: string) =>
  sql.exec<AskRow>("SELECT * FROM sub_asks WHERE id = ?", askId).toArray()[0];

const gameRow = (sql: Sql, gameId: string) =>
  sql
    .exec<GameRow>(
      "SELECT id, team_id, starts_at, status, archived_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];

const canManage = (who: Who, teamId: string) => {
  const rank = who.rank(teamId);
  return rank === "captain" || rank === "alternate";
};

const noticePrefix = (askId: string) => `sub:${askId}:`;

/** A person's request of an ask. A later one, after one that went out, is numbered: under the same id Discord takes it for a repeat. */
function requestId(sql: Sql, askId: string, discordId: string) {
  const first = `${noticePrefix(askId)}${discordId}`;
  const sent = sql
    .exec<{ notice_id: string }>(
      "SELECT notice_id FROM sub_ask_sends WHERE substr(notice_id || ':', 1, length(?1)) = ?1",
      `${first}:`,
    )
    .toArray()
    .map((row) => Number(row.notice_id.slice(first.length + 1)) || 1);
  return sent.length ? `${first}:${Math.max(...sent) + 1}` : first;
}

/** Requests one person may get in a day, from all the server's clubs together. */
const DMS_PER_PERSON_DAY = 3;

export const askEditPrefix = "sub-edit:";
export { captainPrefix, queueCaptain } from "./sub-seat";

/** Whether a later ask of this game and kind stands: the older one offers and starts nothing. */
export const newerAsk = (sql: Sql, askId: string) =>
  sql
    .exec(
      "SELECT 1 FROM sub_asks a JOIN sub_asks mine ON mine.id = ? AND a.game_id = mine.game_id AND a.kind = mine.kind AND a.rowid > mine.rowid",
      askId,
    )
    .toArray().length > 0;

/** Rewrites what people already hold, to what now stands (`sub-messages.ts`). An edit never rings. */
export function queueAskEdits(sql: Sql, askId: string, personId?: string) {
  queueCaptain(sql, askId);
  const asker = askRow(sql, askId)?.started_by ?? "";
  for (const row of sql
    .exec<{ discord_id: string; person_id: string }>(
      `SELECT r.discord_id, p.person_id FROM sub_ask_people p JOIN profiles r ON r.person_id = p.person_id
       WHERE p.ask_id = ?1 AND p.message_id IS NOT NULL AND (?2 IS NULL OR p.person_id = ?2)`,
      askId,
      personId ?? null,
    )
    .toArray()) {
    // Across a block the message stays as it is: it may be the one that says so.
    if (cannotContact(sql, asker, row.person_id)) continue;
    enqueueNotice(
      { sql },
      {
        id: `${askEditPrefix}${askId}:${row.discord_id}`,
        userId: row.discord_id,
        ring: "dm.night",
        startsAt: null,
        module: "team",
        replace: true,
        at: Date.now(),
        // Built from the stored ask just before the edit (`noticeReady`).
        message: {} as Message,
      },
    );
  }
}

/**
 * Whether the person's own yes is still taken from where they stand, while the ask goes on: asked, their turn ran
 * out, or somebody else said no for them.
 */
export const takesYes = (person: {
  state: string;
  asked_at: number | null;
  answered_by: string | null;
}) =>
  person.asked_at !== null &&
  (person.state === "asked" ||
    person.state === "expired" ||
    (person.state === "declined" && person.answered_by !== null));

/** Unsent DMs of an ask; a sent one has left the outbox. One withdrawn unsent does not count against the day. */
const dropNotices = (sql: Pick<SqlStorage, "exec">, prefix: string) => {
  sql.exec(
    "DELETE FROM sub_ask_sends WHERE notice_id IN (SELECT id FROM notices WHERE substr(id, 1, length(?1)) = ?1)",
    prefix,
  );
  sql.exec("DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1", prefix);
};

/**
 * A request that went out counts, also when its ask was stopped while it was on its way and took the row with it. The
 * notice names the ask and the person.
 */
export function recordSubAskSent(
  sql: Pick<SqlStorage, "exec">,
  noticeId: string,
  discordId: string,
  now: number,
) {
  sql.exec(
    `INSERT OR IGNORE INTO sub_ask_sends (notice_id, game_id, person_id, at)
     SELECT ?1, a.game_id, p.person_id, ?3 FROM sub_asks a, profiles p
     WHERE substr(?1, 1, 41) = 'sub:' || a.id || ':' AND p.discord_id = ?2`,
    noticeId,
    discordId,
    now,
  );
}

/** Where a request landed, so it can be rewritten. One that was closed on its way is rewritten at once. */
export function keepSubAskMessage(
  sql: Sql,
  noticeId: string,
  discordId: string,
  sent: { channelId: string; messageId: string },
) {
  const askId = noticeId.slice(4, 40);
  const person = sql
    .exec<{ person_id: string; state: string; ask: string }>(
      `UPDATE sub_ask_people SET channel_id = ?1, message_id = ?2
       WHERE ask_id = ?3 AND person_id = (SELECT person_id FROM profiles WHERE discord_id = ?4)
       RETURNING person_id, state, (SELECT state FROM sub_asks WHERE id = ask_id) AS ask`,
      sent.channelId,
      sent.messageId,
      askId,
      discordId,
    )
    .toArray()[0];
  if (person && (person.ask !== "asking" || person.state !== "asked"))
    queueAskEdits(sql, askId, person.person_id);
}

/**
 * A sub's own no may be undone within their turn, until a newer ask takes over and never across a block: while the ask goes on, or where the ask to them alone ended by that no and, the game not
 * begun, nobody else has the place.
 */
export function canUndo(
  sql: Sql,
  askId: string,
  personId: string,
  now: number,
) {
  const ask = askRow(sql, askId);
  const person = sql
    .exec<{ answered_at: number | null; until: number | null }>(
      "SELECT answered_at, until FROM sub_ask_people WHERE ask_id = ? AND person_id = ? AND state = 'declined' AND answered_by IS NULL",
      askId,
      personId,
    )
    .toArray()[0];
  if (!ask || !person || cannotContact(sql, ask.started_by, personId))
    return false;
  if (
    ask.captain_message === "" ||
    (person.until !== null && person.until <= now)
  )
    return false;
  if (ask.state === "asking") return true;
  const game = gameRow(sql, ask.game_id);
  if (
    ask.state !== "ended" ||
    ask.ended_at !== person.answered_at ||
    !game ||
    !answersOpen(game, now) ||
    spotTaken(sql, ask) ||
    (ask.kind === "goalie" && benchCount(sql, ask.game_id).goalies.in > 0)
  )
    return false;
  // Alone in this ask, not filled since by another, and no other ask standing for the net or for them.
  const others = sql
    .exec<{ n: number }>(
      `SELECT
         (SELECT COUNT(*) FROM sub_ask_people WHERE ask_id = ?1 AND person_id != ?2)
         + (SELECT COUNT(*) FROM sub_asks a WHERE a.id != ?1 AND a.game_id = ?3 AND (
              (a.kind = ?4 AND a.state = 'filled' AND a.ended_at >= ?5)
              OR (a.state = 'asking' AND (a.kind = 'goalie' AND ?4 = 'goalie' OR EXISTS (
                SELECT 1 FROM sub_ask_people p WHERE p.ask_id = a.id AND p.person_id = ?2))))) AS n`,
      askId,
      personId,
      ask.game_id,
      ask.kind,
      ask.ended_at,
    )
    .one().n;
  return others === 0;
}

/** "Undo" under a sub's own no: they are asked again, and an ask that no had ended is open again. */
export function undoDecline(
  sql: Sql,
  askId: string,
  personId: string,
  now: number,
) {
  if (!canUndo(sql, askId, personId, now)) return false;
  sql.exec(
    "UPDATE sub_asks SET state = 'asking', ended_at = NULL, reopened = 1 WHERE id = ? AND state = 'ended'",
    askId,
  );
  sql.exec(
    "UPDATE sub_ask_people SET state = 'asked', answered_at = NULL WHERE ask_id = ? AND person_id = ?",
    askId,
    personId,
  );
  queueAskEdits(sql, askId);
  return true;
}

/** The game a person said yes to as a sub that runs at the same hours as this one. */
export const subbingThen = (sql: Sql, personId: string, gameId: string) =>
  sql
    .exec<{ team: string; kind: "skater" | "goalie" }>(
      `SELECT t.name AS team, a.kind FROM games mine
       JOIN games g ON g.id != mine.id AND g.starts_at < mine.ends_at AND g.ends_at > mine.starts_at AND g.status = 'scheduled'
       JOIN sub_asks a ON a.game_id = g.id
       JOIN sub_ask_people p ON p.ask_id = a.id AND p.person_id = ?1 AND p.state = 'accepted'
       JOIN availability v ON v.game_id = g.id AND v.person_id = ?1 AND v.status = 'in'
       JOIN teams t ON t.id = g.team_id
       WHERE mine.id = ?2 LIMIT 1`,
      personId,
      gameId,
    )
    .toArray()[0];

/**
 * A yes takes the evening. What else was asked of them for those hours and already reached them says so, and keeps
 * Can't, which tells that club; what has not reached them moves on to the next.
 */
function settleEvening(
  sql: Sql,
  personId: string,
  gameId: string,
  now: number,
  quiet: Quiet,
) {
  for (const { id, message_id, discord_id } of sql
    .exec<{ id: string; message_id: string | null; discord_id: string }>(
      `SELECT a.id, p.message_id, r.discord_id FROM games mine
       JOIN games g ON g.id != mine.id AND g.starts_at < mine.ends_at AND g.ends_at > mine.starts_at
       JOIN sub_asks a ON a.game_id = g.id AND a.state = 'asking'
       JOIN sub_ask_people p ON p.ask_id = a.id AND p.person_id = ?1 AND p.state IN ('asked','waiting')
       JOIN profiles r ON r.person_id = p.person_id
       WHERE mine.id = ?2`,
      personId,
      gameId,
    )
    .toArray()) {
    if (message_id) {
      queueAskEdits(sql, id, personId);
      continue;
    }
    sql.exec(
      "UPDATE sub_ask_people SET state = 'expired' WHERE ask_id = ? AND person_id = ?",
      id,
      personId,
    );
    dropNotices(sql, `${noticePrefix(id)}${discord_id}`);
    const ask = askRow(sql, id);
    if (ask) advanceAsk(sql, ask, now, quiet);
  }
}

/** A deleted game's asks go with it: their unsent DMs, their people, then the asks. Runs in the caller's transaction. */
export function forgetGameAsks(sql: Pick<SqlStorage, "exec">, gameId: string) {
  const asks = sql
    .exec<{ id: string }>("SELECT id FROM sub_asks WHERE game_id = ?", gameId)
    .toArray();
  for (const { id } of asks) {
    dropNotices(sql, noticePrefix(id));
    dropNotices(sql, `${captainPrefix}${id}`);
    sql.exec("DELETE FROM sub_ask_people WHERE ask_id = ?", id);
  }
  sql.exec("DELETE FROM sub_ask_sends WHERE game_id = ?", gameId);
  sql.exec("DELETE FROM sub_asks WHERE game_id = ?", gameId);
}

function endAsk(sql: Sql, askId: string, state: AskState, now: number) {
  sql.exec(
    "UPDATE sub_asks SET state = ?, ended_at = ? WHERE id = ? AND state = 'asking'",
    state,
    now,
    askId,
  );
  dropNotices(sql, noticePrefix(askId));
  queueAskEdits(sql, askId);
}

/**
 * When a DM asked at `now` goes out and how long it stands. Inside quiet hours it
 * waits for their end, and a step that runs into them resumes after, unless the
 * game starts within QUIET_ASK_BEFORE of their end. Everyone at once stands until
 * the stop (null); a step is cut at the stop when the ask moves on, read from the
 * game's start then, so a game moved later keeps its asks.
 */
function askWindow(
  game: GameRow,
  now: number,
  mode: AskMode,
  quiet: Quiet,
): { at: number; until: number | null } {
  const span = (instant: number) => {
    const found = quietSpan(
      instant,
      quiet.timeZone,
      quiet.team.quietStart,
      quiet.team.quietEnd,
    );
    return found && game.starts_at >= found.end + QUIET_ASK_BEFORE
      ? found
      : null;
  };
  const at = span(now)?.end ?? now;
  if (mode === "all") return { at, until: null };
  let until = at + askStep(game.starts_at, at);
  const held = span(until);
  if (held) until = held.end + (until - held.start);
  return { at, until };
}

/** The Discord account to ask; null passes the person over: no account, DMs blocked, sub requests Off, away that day, or already In or Maybe. */
function askable(
  sql: Sql,
  ask: AskRow,
  game: GameRow,
  personId: string,
  now: number,
): string | null {
  const asked = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sub_ask_sends WHERE person_id = ? AND at > ?",
      personId,
      now - 86_400,
    )
    .one().n;
  if (asked >= DMS_PER_PERSON_DAY || subbingThen(sql, personId, game.id))
    return null;
  const discord = sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0]?.discord_id;
  if (
    !discord ||
    dmBlocked(sql, personId) ||
    cannotContact(sql, ask.started_by, personId)
  )
    return null;
  if (awayAt(sql, game.starts_at).has(personId)) return null;
  const prefs = playerPrefs(sql, personId);
  if (prefs.subRequests === "off") return null;
  const listed =
    prefs.subRequests === "teams"
      ? teamSubs(sql, game.team_id).find((sub) => sub.personId === personId)
      : undefined;
  if (prefs.subRequests === "teams" && !listed) return null;
  if (
    !subPositionAllowed(
      prefs.subPositions,
      ask.kind,
      ask.position ?? listed?.position,
    )
  )
    return null;
  const answered = sql
    .exec(
      "SELECT 1 FROM availability WHERE game_id = ? AND person_id = ? AND status IN ('in','maybe')",
      game.id,
      personId,
    )
    .toArray().length;
  return answered ? null : discord;
}

function askPerson(
  sql: Sql,
  ask: AskRow,
  game: GameRow,
  personId: string,
  discordId: string,
  now: number,
  quiet: Quiet,
) {
  const { at, until } = askWindow(game, now, ask.mode, quiet);
  sql.exec(
    "UPDATE sub_ask_people SET state = 'asked', asked_at = ?, until = ? WHERE ask_id = ? AND person_id = ?",
    at,
    until,
    ask.id,
    personId,
  );
  const _team =
    sql
      .exec<{ name: string }>(
        "SELECT name FROM teams WHERE id = ?",
        game.team_id,
      )
      .toArray()[0]?.name ?? "";
  const id = requestId(sql, ask.id, discordId);
  // Written when it goes out, by what the ask is then.
  if (levelSends(reminderLevel(sql, personId), "sub"))
    enqueueNotice(
      { sql },
      {
        id,
        userId: discordId,
        ring: "dm.ask",
        startsAt: game.starts_at,
        module: "team",
        at: at * 1000,
        message: {} as Message,
      },
    );
  // Whoever already holds one reads how many are asked now.
  queueAskEdits(sql, ask.id);
  sql.exec("DELETE FROM sub_ask_sends WHERE at <= ?", now - 86_400);
  sql.exec(
    "INSERT OR REPLACE INTO sub_ask_sends (notice_id, game_id, person_id, at) VALUES (?, ?, ?, ?)",
    id,
    game.id,
    personId,
    now,
  );
}

/** The day's limit over all servers: passed over as for this server's own, and the ask goes on. */
export function passOver(
  sql: Sql,
  noticeId: string,
  now: number,
  quiet: Quiet,
) {
  const askId = noticeId.slice(4, 40);
  const ask = askRow(sql, askId);
  if (!ask) return;
  sql.exec(
    `UPDATE sub_ask_people SET state = 'expired', asked_at = NULL, until = NULL
     WHERE ask_id = ? AND state = 'asked' AND person_id IN (SELECT person_id FROM sub_ask_sends WHERE notice_id = ?)`,
    askId,
    noticeId,
  );
  dropNotices(sql, noticeId);
  if (ask.state === "asking") advanceAsk(sql, ask, now, quiet);
}

/** Moves one ask on at `now`: ends it at the stop, expires a step that ran out, and asks whoever is next. */
function advanceAsk(sql: Sql, ask: AskRow, now: number, quiet: Quiet) {
  const game = gameRow(sql, ask.game_id);
  if (
    !game ||
    !answersOpen(game, now) ||
    // An undone no is answered up to the start.
    now >= game.starts_at - (ask.reopened ? 0 : ASK_STOP_BEFORE)
  ) {
    endAsk(sql, ask.id, "ended", now);
    return;
  }
  sql.exec(
    "UPDATE sub_ask_people SET state = 'expired' WHERE ask_id = ? AND state = 'asked' AND until <= ?",
    ask.id,
    now,
  );
  const outstanding = () =>
    sql
      .exec(
        "SELECT 1 FROM sub_ask_people WHERE ask_id = ? AND state = 'asked'",
        ask.id,
      )
      .toArray().length;
  const waiting = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM sub_ask_people WHERE ask_id = ? AND state = 'waiting' ORDER BY seq",
      ask.id,
    )
    .toArray();
  for (const { person_id } of waiting) {
    if (ask.mode === "order" && outstanding()) break;
    const discord = askable(sql, ask, game, person_id, now);
    if (discord) askPerson(sql, ask, game, person_id, discord, now, quiet);
    else
      sql.exec(
        "UPDATE sub_ask_people SET state = 'expired' WHERE ask_id = ? AND person_id = ?",
        ask.id,
        person_id,
      );
  }
  const left = sql
    .exec(
      "SELECT 1 FROM sub_ask_people WHERE ask_id = ? AND state IN ('asked','waiting')",
      ask.id,
    )
    .toArray().length;
  // One of several places may be taken when nobody is left to answer.
  if (!left)
    endAsk(sql, ask.id, saidYes(sql, ask.id) ? "filled" : "ended", now);
}

/** Retire unanswered invitations in both directions. A person who already
 * accepted keeps the game. A one-at-a-time round continues without them. */
export function stopPersonalAsks(
  sql: Sql,
  me: string,
  person: string,
  now: number,
  quiet: Quiet | undefined,
) {
  const rows = sql
    .exec<{ ask_id: string; person_id: string; discord_id: string }>(
      `
    SELECT p.ask_id,p.person_id,r.discord_id FROM sub_ask_people p
    JOIN sub_asks a ON a.id=p.ask_id JOIN profiles r ON r.person_id=p.person_id
    WHERE a.state='asking' AND p.state IN ('waiting','asked','expired')
      AND ((a.started_by=?1 AND p.person_id=?2) OR (a.started_by=?2 AND p.person_id=?1))`,
      me,
      person,
    )
    .toArray();
  for (const row of rows) {
    dropNotices(sql, noticePrefix(row.ask_id) + row.discord_id);
    sql.exec(
      "UPDATE sub_ask_people SET state='expired',asked_at=NULL,until=NULL WHERE ask_id=? AND person_id=?",
      row.ask_id,
      row.person_id,
    );
    queueCaptain(sql, row.ask_id);
    const ask = askRow(sql, row.ask_id);
    if (quiet && ask) advanceAsk(sql, ask, now, quiet);
  }
}

/**
 * Starts asking `personIds` for one open spot: everyone at once, or one at a
 * time in the order given. Captains and Alternates only; anyone already being
 * asked, or waiting to be, for this game is left out.
 */
export function startAsk(
  sql: Sql,
  who: Who,
  gameId: string,
  input: {
    kind: "skater" | "goalie";
    position?: string;
    mode: AskMode;
    personIds: string[];
    availableOnly?: boolean;
    /** More beside those whose answer is out: they join that ask. */
    too?: boolean;
    /** With `too`: the ask they join, from the asker's message. It takes up to three at once. */
    askId?: string;
    /** How many are out: an ask of everyone at once takes that many yeses. */
    places?: number;
  },
  now: number,
  quiet: Quiet,
): SubAsk {
  const game = gameRow(sql, gameId);
  if (!game) throw new InputError("Game not found.");
  if (!canManage(who, game.team_id)) throw new InputError(CA_ONLY);
  if (input.kind !== "skater" && input.kind !== "goalie")
    throw new InputError("Choose skater or goalie.", "kind");
  const position = input.position ?? null;
  if (
    position !== null &&
    (!POSITIONS.includes(position) ||
      (position === "G") !== (input.kind === "goalie"))
  )
    throw new InputError("Choose a position.", "position");
  if (position && input.kind === "skater" && !usesPositions(sql, game.team_id))
    throw new InputError(
      "Position matching is off. Ask for a skater.",
      "position",
    );
  if (input.mode !== "all" && input.mode !== "order")
    throw new InputError("This request is out of date.", "mode");
  const ids = [...new Set(input.personIds)];
  if (!ids.length) throw new InputError("Choose who to ask.", "personIds");
  const members = new Set(
    teamMembership(sql, game.team_id).map((m) => m.personId),
  );
  const opponents = opponentMembers(sql, gameId);
  for (const id of ids) {
    if (!sql.exec("SELECT 1 FROM people WHERE id = ?", id).toArray().length)
      throw new InputError("Player not found.");
    if (members.has(id)) throw new InputError("That player is on this team.");
    if (opponents.has(id))
      throw new InputError("That player is on the other team.");
  }
  if (!answersOpen(game, now) || now >= game.starts_at - ASK_STOP_BEFORE)
    throw new InputError("Too close to the game to ask.");
  if (input.too)
    return askToo(sql, who, game, input.kind, ids, now, quiet, input.askId);
  // One open ask per net: a second Captain, a stale page or an ask that waited for a signal must
  // not find a second goalie for it.
  if (input.kind === "goalie") {
    const other = sql
      .exec<{ id: string }>(
        "SELECT p.id FROM sub_asks a JOIN people p ON p.id = a.started_by WHERE a.game_id = ? AND a.kind = 'goalie' AND a.state = 'asking'",
        gameId,
      )
      .toArray()[0];
    if (other)
      throw new InputError(alreadyAsking(nameOf(sql, other.id)), "kind");
  }
  // Several skater spots may be asked for at once, but nobody is in two open asks for a game, and
  // an open ask's decline or missed turn stands: a start delivered twice finds everyone already
  // asked and is refused, so nobody gets a second DM.
  const busy = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT p.person_id FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id WHERE a.game_id = ? AND a.state = 'asking' AND p.state IN ('asked','waiting','declined','expired')",
        gameId,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  let asking = ids.filter((personId) => !busy.has(personId));
  if (!asking.length) throw new InputError("Already asking them.", "personIds");
  asking = asking.filter((id) => !cannotContact(sql, who.personId, id));
  if (!asking.length)
    throw new InputError("Nobody available for this game.", "personIds");
  // This is one round. A captain's delayed tap can lose recipients, never
  // gain new ones or silently turn into an ordinary ask.
  if (input.availableOnly) {
    if (input.mode !== "all")
      throw new InputError("Ask available subs together.", "mode");
    const active = new Set(
      subCandidates(sql, gameId, input, now)
        .filter((candidate) => candidate.availableUntil)
        .map((candidate) => candidate.personId),
    );
    asking = asking.filter((id) => active.has(id));
    if (!asking.length)
      throw new InputError("Nobody available for this game.", "personIds");
  }
  const places = input.mode === "all" ? Math.max(1, input.places ?? 1) : 1;
  const id = crypto.randomUUID();
  sql.exec(
    "INSERT INTO sub_asks (id, game_id, kind, position, mode, state, started_by, started_at, places) VALUES (?, ?, ?, ?, ?, 'asking', ?, ?, ?)",
    id,
    gameId,
    input.kind,
    position,
    input.mode,
    who.personId,
    now,
    places,
  );
  for (const [index, personId] of asking.entries())
    sql.exec(
      "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES (?, ?, ?, 'waiting')",
      id,
      personId,
      index + 1,
    );
  const row = askRow(sql, id);
  if (!row) throw new InputError("This request is out of date.");
  // What an earlier ask for this spot still offers, its asker reads no more (`sub-captain.ts`).
  for (const earlier of sql
    .exec<{ id: string }>(
      "SELECT id FROM sub_asks WHERE game_id = ? AND kind = ? AND id != ? AND state IN ('stopped','ended') AND captain_message != ''",
      gameId,
      input.kind,
      id,
    )
    .toArray())
    queueCaptain(sql, earlier.id);
  advanceAsk(sql, row, now, quiet);
  return toAsk(askRow(sql, id) ?? row);
}

/** How many yeses the ask takes. */
export const placesOf = (sql: Sql, askId: string) =>
  sql
    .exec<{ places: number }>("SELECT places FROM sub_asks WHERE id = ?", askId)
    .toArray()[0]?.places ?? 1;
const saidYes = (sql: Sql, askId: string) =>
  sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sub_ask_people WHERE ask_id = ? AND state = 'accepted'",
      askId,
    )
    .one().n;

/** How many the asker's own message adds to an ask in one press. */
export const ASK_MORE_AT_ONCE = 3;

/**
 * Asks more while an answer is out: they stand in that one ask, so the first yes takes the spot and closes the others
 * (`replyAsk`). The web adds one goalie beside the one asked, in the ask of the net; the asker's message names its ask,
 * of either kind, and adds up to three.
 */
function askToo(
  sql: Sql,
  who: Who,
  game: GameRow,
  kind: "skater" | "goalie",
  ids: string[],
  now: number,
  quiet: Quiet,
  askId?: string,
): SubAsk {
  const latest = askId
    ? askRow(sql, askId)
    : sql
        .exec<AskRow>(
          "SELECT * FROM sub_asks WHERE game_id = ? AND kind = 'goalie' ORDER BY state = 'asking' DESC, started_at DESC LIMIT 1",
          game.id,
        )
        .toArray()[0];
  if (
    !latest ||
    latest.game_id !== game.id ||
    latest.kind !== kind ||
    (askId
      ? ids.length > ASK_MORE_AT_ONCE
      : kind !== "goalie" || ids.length > 1)
  )
    throw new InputError("This request is out of date.");
  if (latest.state === "filled" || spotTaken(sql, latest))
    throw new InputError(SPOT_TAKEN);
  if (latest.state === "asking") advanceAsk(sql, latest, now, quiet);
  const fresh = ids.filter(
    (personId) =>
      !sql
        .exec(
          `SELECT 1 FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id WHERE a.game_id = ?1 AND p.person_id = ?2
             AND (a.state = 'asking' AND NOT (a.id = ?3 AND p.state = 'waiting'))`,
          game.id,
          personId,
          latest.id,
        )
        .toArray().length,
  );
  if (!fresh.length) throw new InputError("Already asking them.", "personIds");
  const out = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sub_ask_people WHERE ask_id = ? AND state = 'asked'",
      latest.id,
    )
    .one().n;
  if (
    askRow(sql, latest.id)?.state !== "asking" ||
    (!askId && (latest.mode !== "order" || out !== 1))
  )
    throw new InputError("This request is out of date.");
  let joined = 0;
  for (const personId of fresh) {
    const discord = cannotContact(sql, who.personId, personId)
      ? null
      : askable(sql, latest, game, personId, now);
    if (!discord) continue;
    sql.exec(
      `INSERT OR IGNORE INTO sub_ask_people (ask_id, person_id, seq, state)
       SELECT ?1, ?2, COALESCE(MAX(seq), 0) + 1, 'waiting' FROM sub_ask_people WHERE ask_id = ?1`,
      latest.id,
      personId,
    );
    askPerson(sql, latest, game, personId, discord, now, quiet);
    joined++;
  }
  if (!joined)
    throw new InputError("Nobody available for this game.", "personIds");
  return toAsk(latest);
}

/** Stops an ask: nobody else is asked and unsent DMs are withdrawn. Captains and Alternates only. */
export function stopAsk(sql: Sql, who: Who, askId: string, now: number) {
  const ask = askRow(sql, askId);
  if (!ask) throw new InputError("This request is out of date.");
  const game = gameRow(sql, ask.game_id);
  if (!game || !canManage(who, game.team_id)) throw new InputError(CA_ONLY);
  endAsk(sql, askId, "stopped", now);
}

/** What a sub said outside the app, from a Captain or Alternate of the game's team, by the sub's own rules. */
export function replyAskFor(
  sql: Sql,
  who: Who,
  askId: string,
  personId: string,
  reply: "accept" | "decline",
  now: number,
  quiet: Quiet,
) {
  const ask = askRow(sql, askId);
  if (!ask) throw new InputError("This request is out of date.");
  const game = gameRow(sql, ask.game_id);
  if (!game || !canManage(who, game.team_id)) throw new InputError(CA_ONLY);
  return replyAsk(sql, askId, personId, reply, now, quiet, who.personId);
}

/** Members hold every spot of the ask's kind. With members waiting for one, the Captain asked over them, so the sub still plays. */
export function spotTaken(sql: Sql, ask: Pick<AskRow, "game_id" | "kind">) {
  const key = ask.kind === "goalie" ? "goalies" : "skaters";
  const bench = benchCount(sql, ask.game_id);
  return (
    bench[key].max !== null &&
    bench[key].in >= bench[key].max &&
    bench.waitlist[key] === 0
  );
}

const isIn = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec(
      "SELECT 1 FROM availability WHERE game_id = ? AND person_id = ? AND status = 'in'",
      gameId,
      personId,
    )
    .toArray().length > 0;

/**
 * A sub says no after a yes, their own or one said for them, or a Captain or Alternate (`by`) takes back the yes they
 * passed on: they are out as by their own Out, and the ask goes on where it was
 * unless a waiting player has the spot now. Those who heard nothing yet, or said yes to the filled spot and so lost
 * their buttons, are asked in their turn; the others may answer again.
 */
function takeBack(
  sql: Sql,
  ask: AskRow,
  personId: string,
  now: number,
  quiet: Quiet,
  by: string | null,
) {
  const key = ask.kind === "goalie" ? "goalies" : "skaters";
  const held = benchCount(sql, ask.game_id)[key].in;
  // Marked Out since their yes, they are not in that count.
  const counted = isIn(sql, ask.game_id, personId);
  if (by === null)
    answer(sql, { personId, rank: () => "player", onTeam: () => false }, now, {
      gameId: ask.game_id,
      status: "out",
      source: "dm",
    });
  else
    answer(
      sql,
      { personId: by, rank: () => "captain", onTeam: () => true },
      now,
      { gameId: ask.game_id, personId, status: "out", source: "ca" },
    );
  sql.exec(
    "UPDATE sub_ask_people SET state = 'declined', answered_at = ?, answered_by = ?, tapped_at = NULL WHERE ask_id = ? AND person_id = ?",
    now,
    by,
    ask.id,
    personId,
  );
  // Their own message says so too.
  queueAskEdits(sql, ask.id, personId);
  if (ask.state !== "filled") return;
  sql.exec(
    "UPDATE sub_asks SET state = 'asking', ended_at = NULL WHERE id = ?",
    ask.id,
  );
  // One open ask per net, as when an ask starts.
  const otherGoalieAsk =
    ask.kind === "goalie" &&
    sql
      .exec(
        "SELECT 1 FROM sub_asks WHERE game_id = ? AND kind = 'goalie' AND state = 'asking' AND id != ?",
        ask.game_id,
        ask.id,
      )
      .toArray().length > 0;
  if (
    otherGoalieAsk ||
    (counted && benchCount(sql, ask.game_id)[key].in >= held) ||
    spotTaken(sql, ask)
  ) {
    endAsk(sql, ask.id, "ended", now);
    return;
  }
  sql.exec(
    "UPDATE sub_ask_people SET state = 'waiting', asked_at = NULL, until = NULL, answered_by = NULL, tapped_at = NULL WHERE ask_id = ? AND tapped_at IS NOT NULL",
    ask.id,
  );
  // A request withdrawn before it went out has no row among the day's sends.
  sql.exec(
    `UPDATE sub_ask_people SET state = 'waiting', asked_at = NULL, until = NULL
     WHERE ask_id = ?1 AND state = 'taken' AND asked_at > ?2 AND NOT EXISTS (
       SELECT 1 FROM sub_ask_sends s WHERE s.person_id = sub_ask_people.person_id
         AND substr(s.notice_id, 1, length(?3)) = ?3)`,
    ask.id,
    now - 86_400,
    noticePrefix(ask.id),
  );
  sql.exec(
    "UPDATE sub_ask_people SET state = 'asked' WHERE ask_id = ? AND state = 'taken'",
    ask.id,
  );
  sql.exec(
    "UPDATE sub_ask_people SET answered_at = NULL WHERE ask_id = ? AND state IN ('asked','waiting')",
    ask.id,
  );
  // Whoever was asked for another spot of the game meanwhile is not asked twice.
  sql.exec(
    `UPDATE sub_ask_people SET state = 'expired' WHERE ask_id = ?1 AND state IN ('asked','waiting') AND person_id IN (
       SELECT p.person_id FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id
       WHERE a.game_id = ?2 AND a.id != ?1
         AND (p.state = 'accepted' OR (a.state = 'asking' AND p.state IN ('asked','waiting'))))`,
    ask.id,
    ask.game_id,
  );
  advanceAsk(sql, { ...ask, state: "asking", ended_at: null }, now, quiet);
}

/**
 * A sub's answer. The first accept takes the spot and is seated as a guest In;
 * a later one hears the spot is taken. Repeating an answer changes nothing. The
 * sub's own word replaces what a Captain or Alternate said for them, and their no takes back any yes.
 */
export function replyAsk(
  sql: Sql,
  askId: string,
  personId: string,
  reply: "accept" | "decline",
  now: number,
  quiet: Quiet,
  /** The Captain or Alternate who passes on what the sub said outside the app. */
  by: string | null = null,
): { state: "subbing" | "taken" | "passed" | "closed" } {
  const ask = askRow(sql, askId);
  const person = sql
    .exec<{
      state: string;
      asked_at: number | null;
      answered_by: string | null;
    }>(
      "SELECT state, asked_at, answered_by FROM sub_ask_people WHERE ask_id = ? AND person_id = ?",
      askId,
      personId,
    )
    .toArray()[0];
  if (!ask || !person) throw new InputError("This request is out of date.");
  // The sub's own word, where someone else had answered for them.
  const corrects = by === null && person.answered_by !== null;
  if (
    person.state === "accepted" &&
    reply === "decline" &&
    (by === null || person.answered_by !== null)
  ) {
    takeBack(sql, ask, personId, now, quiet, by);
    return { state: "passed" };
  }
  if (
    corrects &&
    (person.state === "accepted" ||
      (person.state === "declined" && reply === "decline"))
  ) {
    sql.exec(
      "UPDATE sub_ask_people SET answered_at = ?, answered_by = NULL, tapped_at = NULL WHERE ask_id = ? AND person_id = ?",
      now,
      askId,
      personId,
    );
    if (person.state === "accepted") {
      sql.exec(
        "UPDATE availability SET set_by = ?1, source = 'dm' WHERE game_id = ?2 AND person_id = ?1 AND status = 'in'",
        personId,
        ask.game_id,
      );
      // The asker's message loses its Undo.
      queueCaptain(sql, askId);
    }
  }
  if (person.state === "accepted") {
    // Out since their yes: their own word takes the spot again, if it is still there. A word passed on does not.
    if (!isIn(sql, ask.game_id, personId)) {
      if (by !== null) return { state: "passed" };
      if (cannotContact(sql, ask.started_by, personId))
        return { state: "closed" };
      if (spotTaken(sql, ask)) return { state: "taken" };
      seatSub(sql, ask.game_id, personId, now, null);
      return { state: "subbing" };
    }
    // Still in, after the game went to another date.
    if (
      by === null &&
      sql
        .exec(
          "SELECT 1 FROM availability WHERE game_id = ? AND person_id = ? AND status = 'in' AND reconfirm = 1",
          ask.game_id,
          personId,
        )
        .toArray().length
    )
      answer(
        sql,
        { personId, rank: () => "player", onTeam: () => false },
        now,
        { gameId: ask.game_id, status: "in", source: "dm" },
      );
    return { state: "subbing" };
  }
  if (by === null && cannotContact(sql, ask.started_by, personId))
    return { state: "closed" };
  if (ask.state === "filled" || person.state === "taken") {
    // What they say to a filled spot counts if it opens again.
    if (by === null && ask.state === "filled")
      sql.exec(
        reply === "accept"
          ? "UPDATE sub_ask_people SET tapped_at = ? WHERE ask_id = ? AND person_id = ? AND asked_at IS NOT NULL AND (state IN ('taken','expired') OR (state = 'declined' AND answered_by IS NOT NULL))"
          : "UPDATE sub_ask_people SET state = 'declined', answered_at = ?, tapped_at = NULL WHERE ask_id = ? AND person_id = ? AND asked_at IS NOT NULL AND state IN ('taken','expired')",
        now,
        askId,
        personId,
      );
    return { state: "taken" };
  }
  // The sub hears what became of an ask that is over, not a no they may never have said.
  if (by === null && reply === "accept" && ask.state !== "asking")
    return { state: "closed" };
  // A decline stands: only someone asked, or whose turn ran out, may answer, or a sub whose no was said for them.
  const anew = corrects && reply === "accept";
  if (person.state === "declined" && !anew) return { state: "passed" };
  if (!takesYes(person)) throw new InputError("This request is out of date.");
  if (ask.state === "asking") advanceAsk(sql, ask, now, quiet);
  if (askRow(sql, askId)?.state !== "asking") return { state: "closed" };
  if (
    by !== null &&
    (cannotContact(sql, ask.started_by, personId) ||
      cannotContact(sql, by, personId))
  )
    throw new InputError("This request is out of date.");
  if (reply === "decline") {
    sql.exec(
      "UPDATE sub_ask_people SET state = 'declined', answered_at = ?, answered_by = ? WHERE ask_id = ? AND person_id = ? AND state IN ('asked','expired')",
      now,
      by,
      askId,
      personId,
    );
    queueAskEdits(sql, askId);
    advanceAsk(sql, ask, now, quiet);
    return { state: "passed" };
  }
  // Already in net or on the ice somewhere else at those hours.
  if (subbingThen(sql, personId, ask.game_id)) return { state: "closed" };
  // Members filled the seat while asking: the spot is taken.
  if (spotTaken(sql, ask)) {
    sql.exec(
      "UPDATE sub_ask_people SET state = 'taken', answered_at = ?, answered_by = NULL WHERE ask_id = ? AND (state IN ('asked','expired') OR person_id = ?)",
      now,
      askId,
      personId,
    );
    endAsk(sql, askId, "ended", now);
    return { state: "taken" };
  }
  seatSub(sql, ask.game_id, personId, now, by);
  sql.exec(
    "UPDATE sub_ask_people SET state = 'accepted', answered_at = ?, answered_by = ? WHERE ask_id = ? AND person_id = ?",
    now,
    by,
    askId,
    personId,
  );
  if (saidYes(sql, askId) < placesOf(sql, askId) && !spotTaken(sql, ask)) {
    // Another place is open: the others keep their buttons.
    queueAskEdits(sql, askId);
    advanceAsk(sql, ask, now, quiet);
  } else {
    sql.exec(
      "UPDATE sub_ask_people SET state = 'taken', answered_at = ? WHERE ask_id = ? AND state = 'asked'",
      now,
      askId,
    );
    endAsk(sql, askId, "filled", now);
  }
  settleEvening(sql, personId, ask.game_id, now, quiet);
  // Two merged games can leave two goalie asks open: the net is filled, so the other one stops.
  if (ask.kind === "goalie")
    for (const { id } of sql
      .exec<{ id: string }>(
        "SELECT id FROM sub_asks WHERE game_id = ? AND kind = 'goalie' AND state = 'asking'",
        ask.game_id,
      )
      .toArray())
      endAsk(sql, id, "stopped", now);
  return { state: "subbing" };
}

/**
 * Seats an accepted sub as a guest In through the same answer write as everyone else; the accepted
 * ask is what lets a non-member answer. A guest never takes a waitlist place (`joinSeat`), so the
 * sub plays and the members waiting keep theirs. A Captain's word (`by`) is held to the sub's own
 * rules and stored as an answer the Captain gave.
 */
function seatSub(
  sql: Sql,
  gameId: string,
  personId: string,
  now: number,
  by: string | null,
) {
  sql.exec(
    `INSERT INTO availability (game_id, person_id, status, guest, source, set_by, set_at, first_set_at)
     VALUES (?, ?, 'out', 1, 'dm', ?, ?, ?)
     ON CONFLICT (game_id, person_id) DO UPDATE SET guest = 1, wait_seq = NULL`,
    gameId,
    personId,
    personId,
    now,
    now,
  );
  if (by !== null && by !== personId) {
    checkAnswerIn(sql, gameId, personId, false, null);
    answer(
      sql,
      { personId: by, rank: () => "captain", onTeam: () => true },
      now,
      { gameId, personId, status: "in", source: "ca" },
    );
  } else
    answer(sql, { personId, rank: () => "player", onTeam: () => false }, now, {
      gameId,
      status: "in",
      source: "dm",
    });
}

/** Each ask of a game, oldest first. */
export function askStatus(sql: Sql, gameId: string): AskStatus[] {
  const startsAt = gameRow(sql, gameId)?.starts_at ?? 0;
  return sql
    .exec<AskRow>(
      "SELECT * FROM sub_asks WHERE game_id = ? ORDER BY started_at, id",
      gameId,
    )
    .toArray()
    .map((ask) => {
      const counts = sql
        .exec<{ asked: number; of: number }>(
          "SELECT COUNT(asked_at) AS asked, COUNT(*) AS of FROM sub_ask_people WHERE ask_id = ?",
          ask.id,
        )
        .one();
      const current =
        ask.mode === "order" && ask.state === "asking"
          ? sql
              .exec<{ person_id: string; until: number }>(
                "SELECT person_id, until FROM sub_ask_people WHERE ask_id = ? AND state = 'asked' ORDER BY seq",
                ask.id,
              )
              .toArray()[0]
          : undefined;
      return {
        askId: ask.id,
        kind: ask.kind,
        position: ask.position,
        asked: counts.asked,
        of: counts.of,
        current: current
          ? {
              personId: current.person_id,
              until: Math.min(current.until, startsAt - ASK_STOP_BEFORE),
            }
          : null,
        state: ask.state,
      };
    });
}

/** Before the team schema is in place there are no asks. */
const hasAsks = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sub_asks'",
    )
    .toArray().length > 0;

/** The next moment an ask must move on, epoch seconds: a step running out or a stop. Null when nothing is being asked. */
export function nextAskWake(sql: Sql): number | null {
  if (!hasAsks(sql)) return null;
  const row = sql
    .exec<{ at: number | null }>(
      `SELECT MIN(at) AS at FROM (
         SELECT CASE WHEN sub_asks.reopened THEN games.starts_at ELSE games.starts_at - ? END AS at FROM sub_asks JOIN games ON games.id = sub_asks.game_id
           WHERE sub_asks.state = 'asking'
         UNION ALL
         SELECT p.until FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id
           WHERE a.state = 'asking' AND p.state = 'asked'
       )`,
      ASK_STOP_BEFORE,
    )
    .one();
  return row.at ?? null;
}

/** Moves every open ask on at `now`. Safe to run again: a step that has not run out changes nothing, and a DM is queued once. */
export function advanceAsks(sql: Sql, now: number, quiet: Quiet) {
  if (!hasAsks(sql)) return;
  for (const ask of sql
    .exec<AskRow>("SELECT * FROM sub_asks WHERE state = 'asking'")
    .toArray())
    advanceAsk(sql, ask, now, quiet);
}

onGameMerged(
  "sub_asks",
  (sql, from, to) => {
    if (tableExists(sql, "sub_asks"))
      sql.exec("UPDATE sub_asks SET game_id = ? WHERE game_id = ?", to, from);
    if (tableExists(sql, "sub_ask_sends"))
      // The day's requests count against the game that survives.
      sql.exec(
        "UPDATE sub_ask_sends SET game_id = ? WHERE game_id = ?",
        to,
        from,
      );
  },
  { tables: ["sub_asks", "sub_ask_sends"], after: ["seats"] },
);

export type AskedState = "asked" | "yes" | "no" | "no-reply";

/**
 * Everyone an ask has reached, in ask order, with their answer and when it last changed; who is
 * up now and who has not been asked yet (order mode only); and who took the spot. Read from the
 * stored rows. A person passed over without a DM was never asked: they are in `skipped`, not `asked`, so the three lists add up to the ask's `of`. An ask that
 * has closed treats a DM left unanswered as no reply.
 */
export function askRoster(sql: Sql, askId: string, ended = false) {
  const ask = askRow(sql, askId);
  const rows = ask
    ? sql
        .exec<{
          person_id: string;
          state: string;
          asked_at: number | null;
          until: number | null;
          answered_at: number | null;
        }>(
          "SELECT person_id, state, asked_at, until, answered_at FROM sub_ask_people WHERE ask_id = ? ORDER BY seq",
          askId,
        )
        .toArray()
    : [];
  const asked: { personId: string; state: AskedState; at: number | null }[] =
    [];
  const next: string[] = [];
  const skipped: string[] = [];
  let accepted: string | null = null;
  for (const row of rows) {
    if (row.state === "accepted") accepted = row.person_id;
    if (
      row.state === "waiting" &&
      ask?.mode === "order" &&
      ask.state === "asking" &&
      !ended
    ) {
      next.push(row.person_id);
      continue;
    }
    if (row.state === "waiting" || row.asked_at === null) {
      skipped.push(row.person_id);
      continue;
    }
    const open = ask?.state === "asking" && !ended;
    const state: AskedState =
      row.state === "accepted"
        ? "yes"
        : row.state === "declined"
          ? "no"
          : row.state === "asked" && open
            ? "asked"
            : "no-reply";
    asked.push({
      personId: row.person_id,
      state,
      at:
        state === "asked"
          ? row.asked_at
          : state === "no-reply"
            ? row.state === "expired"
              ? (row.until ?? row.asked_at)
              : (row.answered_at ?? ask?.ended_at ?? row.asked_at)
            : row.answered_at,
    });
  }
  return { asked, next, skipped, accepted };
}

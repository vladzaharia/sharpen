import { ANSWERS_CLOSED, CA_ONLY } from "../copy";
import { checkTeamText } from "../core/team-text";
import { InputError } from "../errors";
import { afterAnswer } from "./answer-effects";
import { checkAnswerIn, suspendedAmong } from "./eligibility";
import { onGameMerged } from "./league/game-merged";
import { type PlayerKind, teamPlayerKinds } from "./positions";
import type { Rank } from "./ranks";
import { acceptedSpot, ownIn } from "./sub-seat";
import { seatIn, waitlistPlace } from "./waitlist";

type Sql = Pick<SqlStorage, "exec">;

/** The answers closed at the game's start; a caller tells it from other refusals by this class, never by its text. */
export class AnswersClosedError extends InputError {
  constructor() {
    super(ANSWERS_CLOSED);
    this.name = "AnswersClosedError";
  }
}
/** The person answered for is not on the team. */
export class NotOnTeamError extends InputError {
  constructor() {
    super("That player is not on this team.");
    this.name = "NotOnTeamError";
  }
}

export const ANSWERS = ["in", "maybe", "out"] as const;
export type Answer = (typeof ANSWERS)[number];
export type Timing = "on_time" | "late" | "early" | "late_early";
/** Where an answer came from; a Captain or Alternate answering for a player is `ca`. */
export type AnswerSource = "card" | "dm" | "web" | "ca" | "away" | "gameday";
const OWN_SOURCES: readonly AnswerSource[] = ["card", "dm", "web", "away"];
const FOR_SOURCES: readonly AnswerSource[] = ["ca", "gameday"];
const NOTE_MAX = 60;

export type AnswerRow = {
  game_id: string;
  person_id: string;
  status: Answer;
  timing: Timing;
  note: string;
  running_late_at: number | null;
  /** How late, 5, 10, 15, 20 or 30 (30 meaning 30 or more); null when not said. */
  running_late_minutes: number | null;
  guest: number;
  source: AnswerSource;
  set_by: string;
  set_at: number;
  first_set_at: number;
  after_publish: number;
  reconfirm: number;
  version: number;
  /** The time away that gave this answer; any answer after it clears it. */
  away_id?: string | null;
  /** Set while the In waits for a seat; lower goes first. */
  wait_seq: number | null;
  /** When the player last moved up from the waitlist. */
  moved_up_at: number | null;
};

/** The verified caller, resolved by the route from the session or interaction. */
export type Answerer = {
  personId: string;
  /** The caller's rank on a team; null when they are not on it. */
  rank: (teamId: string) => Rank | null;
  /** Whether another person is on the team (a role or a roster entry). */
  onTeam: (teamId: string, personId: string) => boolean;
  /**
   * A manager acting in Game Day on a team they hold no seat on: may answer for a player on that
   * team, as a Captain or Alternate may. It adds nothing to answering for oneself, which needs a rank.
   */
  actingManager?: boolean;
};

export type AnswerInput = {
  gameId: string;
  /** Another player's id for an answer-for; omitted or the caller's own for a player's own answer. */
  personId?: string;
  status: Answer;
  /** Omitted keeps the stored value; an Out answer has neither. */
  late?: boolean;
  early?: boolean;
  /** How late: one of LATE_MINUTES. Omitted keeps the stored value; null clears it. Cleared whenever the answer is not late. */
  lateMinutes?: number | null;
  /** Omitted keeps the stored note. */
  note?: string;
  source?: AnswerSource;
  /** The version the caller saw; null for "no answer yet". A mismatch is refused. */
  expectedVersion?: number | null;
  /** An answer-for the Captain confirmed after being asked: In for a suspended player (18.7), with the hash of the issue they were shown. */
  anyway?: boolean;
  hash?: string;
};

type Game = {
  id: string;
  team_id: string;
  starts_at: number;
  status: string;
  archived_at: number | null;
};

function findGame(sql: Sql, id: string): Game {
  const game = sql
    .exec<Game>(
      "SELECT id, team_id, starts_at, status, archived_at FROM games WHERE id = ?",
      id,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  return game;
}

/** Answers close at the game's start (design 8.4). */
export const answersOpen = (
  game: Pick<Game, "starts_at" | "status" | "archived_at">,
  now: number,
) => game.status === "scheduled" && !game.archived_at && now < game.starts_at;

/** The choices for how late a player is running; 30 means "30 or more". */
export const LATE_MINUTES = [5, 10, 15, 20, 30] as const;

export const timingOf = (late: boolean, early: boolean): Timing =>
  late ? (early ? "late_early" : "late") : early ? "early" : "on_time";

export const isLate = (timing: Timing) =>
  timing === "late" || timing === "late_early";
export const leavesEarly = (timing: Timing) =>
  timing === "early" || timing === "late_early";

function cleanNote(value: unknown): string {
  if (typeof value !== "string" || value.length > NOTE_MAX)
    throw new InputError(`Keep it under ${NOTE_MAX} characters.`, "note");
  checkTeamText(value, "note");
  return value.trim();
}

const rosterPublished = (sql: Sql, gameId: string) => {
  const table = sql
    .exec("SELECT 1 FROM sqlite_master WHERE name = 'rosters'")
    .toArray();
  if (!table.length) return false;
  return (
    sql
      .exec(
        "SELECT 1 FROM rosters WHERE game_id = ? AND state = 'published'",
        gameId,
      )
      .toArray().length > 0
  );
};

/** The answer as a message words it: with the place on the waitlist a yes may hold. */
export function answerAndPlace(sql: Sql, gameId: string, personId: string) {
  const row = answerOf(sql, gameId, personId);
  return row && { ...row, place: waitlistPlace(sql, gameId, personId) };
}

export function answerOf(
  sql: Sql,
  gameId: string,
  personId: string,
): AnswerRow | null {
  return (
    sql
      .exec<AnswerRow>(
        "SELECT * FROM availability WHERE game_id = ? AND person_id = ?",
        gameId,
        personId,
      )
      .toArray()[0] ?? null
  );
}

export type AnswerResult = {
  answer: AnswerRow;
  /** False when the request repeated what was already stored. */
  changed: boolean;
  /** The caller answered for someone else. */
  forOther: boolean;
  /** The one-based place on the waitlist; null when playing or not In. */
  waitlisted: number | null;
};

/**
 * Records one answer. A player answers only for themselves; a Captain or
 * Alternate of the game's team may answer for a player, recorded in `set_by`
 * and `source`. Checks first, then one write, so the caller's transaction
 * holds either all of it or nothing. A repeated request changes nothing.
 */
export function answer(
  sql: Sql,
  who: Answerer,
  now: number,
  input: AnswerInput,
): AnswerResult {
  const game = findGame(sql, input.gameId);
  const target = input.personId ?? who.personId;
  const forOther = target !== who.personId;
  if (!ANSWERS.includes(input.status))
    throw new InputError("Choose In, Maybe or Out.", "status");
  if (forOther) {
    const rank = who.rank(game.team_id);
    if (rank !== "captain" && rank !== "alternate" && !who.actingManager)
      throw new InputError(CA_ONLY);
    if (!who.onTeam(game.team_id, target)) throw new NotOnTeamError();
  } else if (!who.rank(game.team_id)) {
    throw new InputError("You are not on this team.");
  }
  const source = input.source ?? (forOther ? "ca" : "card");
  if (!(forOther ? FOR_SOURCES : OWN_SOURCES).includes(source))
    throw new InputError("This request is out of date.", "source");
  if (!answersOpen(game, now)) throw new AnswersClosedError();
  const person = sql
    .exec("SELECT 1 FROM people WHERE id = ?", target)
    .toArray();
  if (!person.length) throw new InputError("Player not found.");
  if (input.status === "in")
    checkAnswerIn(
      sql,
      game.id,
      target,
      forOther,
      input.anyway === true && typeof input.hash === "string"
        ? input.hash
        : null,
    );

  const before = answerOf(sql, game.id, target);
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== (before ? before.version : null)
  )
    throw new InputError("Answers changed.");
  const note = input.note === undefined ? undefined : cleanNote(input.note);
  const timing: Timing =
    input.status === "out"
      ? "on_time"
      : input.late === undefined && input.early === undefined
        ? (before?.timing ?? "on_time")
        : timingOf(
            input.late ?? (before ? isLate(before.timing) : false),
            input.early ?? (before ? leavesEarly(before.timing) : false),
          );
  const stored = note ?? before?.note ?? "";
  if (
    input.lateMinutes !== undefined &&
    input.lateMinutes !== null &&
    !(LATE_MINUTES as readonly number[]).includes(input.lateMinutes)
  )
    throw new InputError("Choose how late.", "minutes");
  const wasLate = before ? isLate(before.timing) : false;
  const nowLate = isLate(timing);
  const lateMinutes = !nowLate
    ? null
    : input.lateMinutes === undefined
      ? (before?.running_late_minutes ?? null)
      : input.lateMinutes;
  // When it was said: the moment the player became late, or changed how late.
  const lateAt = !nowLate
    ? null
    : !wasLate || lateMinutes !== (before?.running_late_minutes ?? null)
      ? now
      : (before?.running_late_at ?? now);
  if (!forOther && input.status === "in") ownIn(sql, game.id, target, source);
  if (
    before &&
    before.status === input.status &&
    before.timing === timing &&
    (before.running_late_minutes ?? null) === lateMinutes &&
    before.note === stored &&
    // An explicit skip must survive a future date change, even after an ordinary Out.
    (source === "away" ? before.source === "away" : !before.away_id) &&
    !before.reconfirm
  )
    return {
      answer: before,
      changed: false,
      forOther,
      waitlisted: waitlistPlace(sql, game.id, target),
    };

  const afterPublish = rosterPublished(sql, game.id) ? 1 : 0;
  sql.exec(
    `INSERT INTO availability (game_id, person_id, status, timing, note, source, set_by, set_at, first_set_at, after_publish, running_late_at, running_late_minutes, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT (game_id, person_id) DO UPDATE SET
       status = excluded.status, timing = excluded.timing, note = excluded.note,
       source = excluded.source, set_by = excluded.set_by, set_at = excluded.set_at,
       after_publish = MAX(availability.after_publish, excluded.after_publish),
       running_late_at = excluded.running_late_at, running_late_minutes = excluded.running_late_minutes,
       away_id = NULL, reconfirm = 0, version = availability.version + 1`,
    game.id,
    target,
    input.status,
    timing,
    stored,
    source,
    who.personId,
    now,
    now,
    afterPublish,
    lateAt,
    lateMinutes,
  );
  sql.exec(
    "INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    game.id,
    target,
    input.status,
    timing,
    source,
    who.personId,
    now,
  );
  afterAnswer(
    sql,
    game,
    target,
    now,
    input.status === "in" && before?.status !== "in",
  );
  const saved = answerOf(sql, game.id, target);
  if (!saved) throw new InputError("Answers changed.");
  return {
    answer: saved,
    changed: true,
    forOther,
    waitlisted: waitlistPlace(sql, game.id, target),
  };
}

/** Every answer to a game that stands, earliest first; one waiting to be asked again after a date change is not an answer yet. */
export function answersFor(sql: Sql, gameId: string): AnswerRow[] {
  return sql
    .exec<AnswerRow>(
      "SELECT * FROM availability WHERE game_id = ? AND reconfirm = 0 ORDER BY first_set_at, person_id",
      gameId,
    )
    .toArray();
}

/** Every answer as last given, including one waiting to be asked again: who a change to the game tells. */
export function heldAnswersFor(sql: Sql, gameId: string): AnswerRow[] {
  return sql
    .exec<AnswerRow>(
      "SELECT * FROM availability WHERE game_id = ? ORDER BY first_set_at, person_id",
      gameId,
    )
    .toArray();
}

/** The most recent goalie to withdraw after answering In, only while no goalie is In. */
export function lastGoalieOut(sql: Sql, game: Pick<Game, "id" | "team_id">) {
  const kinds = teamPlayerKinds(sql, game.team_id);
  const goalies = sql
    .exec<
      Pick<AnswerRow, "person_id" | "status" | "guest" | "set_at"> & {
        position: string | null;
      }
    >(
      `SELECT a.person_id, a.status, a.guest, a.set_at, s.position
         FROM availability a LEFT JOIN active_roster_slots s
           ON s.game_id = a.game_id AND s.position = 'G'
          AND ((a.status = 'in' AND s.person_id = a.person_id)
            OR (a.status = 'out' AND s.person_id IS NULL AND s.vacated_by = a.person_id))
        WHERE a.game_id = ? AND a.status IN ('in', 'out')
        ORDER BY a.set_at DESC, s.position DESC`,
      game.id,
    )
    .toArray()
    .filter((row) => {
      // Honor the player assigned to goal or the one who just vacated it.
      if (row.position === "G") return true;
      if (row.guest && row.status === "in")
        return seatIn(sql, game, row.person_id, true) === "goalie";
      return kinds.get(row.person_id) === "goalie";
    });
  if (!goalies.length || goalies.some((row) => row.status === "in")) return;
  const previouslyIn = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT DISTINCT person_id FROM availability_log WHERE game_id = ? AND status = 'in'",
        game.id,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  return goalies.find((row) => previouslyIn.has(row.person_id));
}

/** The answers as the card shows them: an In from a player suspended for the game counts Out, with no mark (18.7). */
export function shownAnswers(sql: Sql, gameId: string): AnswerRow[] {
  const rows = answersFor(sql, gameId);
  const out = suspendedAmong(
    sql,
    gameId,
    rows.filter((row) => row.status === "in").map((row) => row.person_id),
  );
  return rows.map((row) =>
    out.has(row.person_id) ? { ...row, status: "out" as const } : row,
  );
}

/** Who is In and playing: holding a seat, not waiting, not suspended. The one list every In count, card and lineup fallback reads. */
export const seated = (sql: Sql, gameId: string): Set<string> => {
  const ids = registeredFor(sql, gameId);
  const out = suspendedAmong(sql, gameId, ids);
  return new Set(ids.filter((id) => !out.has(id)));
};

/** Without a lineup, goalies are the seated players in goal for this game, including substitutes. */
export function goaliesIn(
  sql: Sql,
  gameId: string,
  playing: ReadonlySet<string>,
  kinds: ReadonlyMap<string, PlayerKind>,
  answers = answersFor(sql, gameId),
) {
  return answers.flatMap(({ person_id, guest }) => {
    if (!playing.has(person_id)) return [];
    const spot = guest ? acceptedSpot(sql, gameId, person_id) : null;
    return (spot?.kind ?? kinds.get(person_id)) === "goalie" ? [person_id] : [];
  });
}

/** The counts the card shows: In is who is seated, so a player on the waitlist is in none of the three. */
export function answerCounts(sql: Sql, gameId: string): Record<Answer, number> {
  const counts: Record<Answer, number> = {
    in: seated(sql, gameId).size,
    maybe: 0,
    out: 0,
  };
  for (const row of shownAnswers(sql, gameId))
    if (row.status !== "in") counts[row.status]++;
  return counts;
}

/** The answers that count as In and playing (a waitlisted In does not): the card, the lineup and offers all read this one list. */
export const registeredAnswers = (sql: Sql, gameId: string): AnswerRow[] =>
  answersFor(sql, gameId).filter(
    (row) => row.status === "in" && row.wait_seq === null,
  );

/** The people who answered In: "registered" for a sharpening offer (decision D29) and the lineup's pool. */
export const registeredFor = (sql: Sql, gameId: string): string[] =>
  registeredAnswers(sql, gameId).map((row) => row.person_id);

/** Members who have not answered; `members` are the team's person ids. */
export function noReply(sql: Sql, gameId: string, members: string[]): string[] {
  const answered = new Set(answersFor(sql, gameId).map((row) => row.person_id));
  return members.filter((id) => !answered.has(id));
}

/** Marks every answer to a game for reconfirmation after a date change (design 8.4, moves); a skipped game stays skipped (T14b). */
export function requestReconfirm(sql: Sql, gameId: string) {
  sql.exec(
    "UPDATE availability SET reconfirm = 1 WHERE game_id = ? AND source != 'away'",
    gameId,
  );
}

// Where both games hold an answer for a person, the one set last stays.
onGameMerged(
  "availability",
  (sql, from, to) => {
    sql.exec(
      "DELETE FROM availability WHERE game_id = ? AND EXISTS (SELECT 1 FROM availability l WHERE l.game_id = ? AND l.person_id = availability.person_id AND l.set_at > availability.set_at)",
      to,
      from,
    );
    sql.exec(
      "DELETE FROM availability WHERE game_id = ? AND person_id IN (SELECT person_id FROM availability WHERE game_id = ?)",
      from,
      to,
    );
    sql.exec("UPDATE availability SET game_id = ? WHERE game_id = ?", to, from);
  },
  { tables: ["availability"] },
);
onGameMerged(
  "availability_log",
  (sql, from, to) =>
    sql.exec(
      "UPDATE availability_log SET game_id = ? WHERE game_id = ?",
      to,
      from,
    ),
  { tables: ["availability_log"] },
);

/** Takes back answers first given at `at`; one changed since is left as it is. Returns how many were taken. */
export function takeBack(
  sql: Sql,
  personId: string,
  gameIds: readonly string[],
  at: number,
  now: number,
) {
  let taken = 0;
  for (const gameId of gameIds) {
    const game = findGame(sql, gameId);
    if (!answersOpen(game, now)) continue;
    if (answerOf(sql, gameId, personId)?.set_at !== at) continue;
    sql.exec(
      "DELETE FROM availability WHERE game_id = ? AND person_id = ?",
      gameId,
      personId,
    );
    afterAnswer(sql, game, personId, now, false);
    taken++;
  }
  return taken;
}

import { Temporal } from "@js-temporal/polyfill";
import { CA_ONLY } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { InputError } from "../errors";
import { noMentions } from "../protocol";
import type { Answerer } from "./availability";
import { teamMembership } from "./league/matching";
import { seated } from "./waitlist";

type Sql = Pick<SqlStorage, "exec">;

/** The six duties a team can turn on; their names are `DUTY_NAMES` in copy.ts. */
export const DUTIES = [
  "beer",
  "pucks",
  "water",
  "snacks",
  "laundry",
  "scorekeeper",
] as const;
export type Duty = (typeof DUTIES)[number];

/** Duties are given out for games starting this many days ahead, counted in the game's own calendar days. */
export const DUTY_ASSIGN_BEFORE = 7;
const ZONE = "America/Los_Angeles";

const isDuty = (value: string): value is Duty =>
  (DUTIES as readonly string[]).includes(value);
const inOrder = (duties: Iterable<Duty>) => {
  const set = new Set(duties);
  return DUTIES.filter((duty) => set.has(duty));
};
const checked = (duties: readonly string[]): Duty[] => {
  for (const duty of duties)
    if (!isDuty(duty)) throw new InputError("Choose a duty.");
  return inOrder(duties as Duty[]);
};

/** The duties a team has turned on, in the fixed order. */
export const dutiesOn = (sql: Sql, teamId: string): Duty[] =>
  inOrder(
    sql
      .exec<{ duty: Duty }>(
        "SELECT duty FROM team_duties WHERE team_id = ?",
        teamId,
      )
      .toArray()
      .map((row) => row.duty),
  );

/**
 * Replaces the duties a team has on. A duty turned off leaves the games that have not started, with its holders and
 * unsent handover DMs; games already started or final keep theirs as history. In the caller's transaction.
 */
export function saveDutiesOn(
  sql: Sql,
  teamId: string,
  duties: Duty[],
  now = Math.floor(Date.now() / 1000),
) {
  const next = checked(duties);
  for (const duty of dutiesOn(sql, teamId).filter((d) => !next.includes(d)))
    for (const { id } of sql
      .exec<{ id: string }>(
        "SELECT id FROM games WHERE team_id = ? AND starts_at > ? AND status NOT IN ('final', 'forfeit')",
        teamId,
        now,
      )
      .toArray()) {
      sql.exec(
        "DELETE FROM game_duties WHERE game_id = ? AND duty = ?",
        id,
        duty,
      );
      sql.exec(
        "DELETE FROM notices WHERE id LIKE ?",
        `game:${id}:duty:${duty}:%`,
      );
    }
  sql.exec("DELETE FROM team_duties WHERE team_id = ?", teamId);
  for (const duty of next)
    sql.exec(
      "INSERT INTO team_duties (team_id, duty) VALUES (?, ?)",
      teamId,
      duty,
    );
}

/** The duties a person has opted in to, by team. */
export function dutyOptIns(
  sql: Sql,
  personId: string,
): { teamId: string; duties: Duty[] }[] {
  const byTeam = new Map<string, Duty[]>();
  for (const row of sql
    .exec<{ team_id: string; duty: Duty }>(
      "SELECT team_id, duty FROM duty_optins WHERE person_id = ? ORDER BY team_id",
      personId,
    )
    .toArray())
    byTeam.set(row.team_id, [...(byTeam.get(row.team_id) ?? []), row.duty]);
  return [...byTeam].map(([teamId, duties]) => ({
    teamId,
    duties: inOrder(duties),
  }));
}

/** Replaces the duties a person is in the rotation for on a team; one already held keeps its date. */
export function saveDutyOptIns(
  sql: Sql,
  personId: string,
  teamId: string,
  duties: Duty[],
  now: number,
) {
  const next = checked(duties);
  if (
    next.length &&
    !teamMembership(sql, teamId).some((m) => m.personId === personId)
  )
    throw new InputError("That player is not on this team.");
  const kept = new Map(
    sql
      .exec<{ duty: Duty; at: number }>(
        "SELECT duty, at FROM duty_optins WHERE team_id = ? AND person_id = ?",
        teamId,
        personId,
      )
      .toArray()
      .map((row) => [row.duty, row.at]),
  );
  sql.exec(
    "DELETE FROM duty_optins WHERE team_id = ? AND person_id = ?",
    teamId,
    personId,
  );
  for (const duty of next)
    sql.exec(
      "INSERT INTO duty_optins (team_id, person_id, duty, at) VALUES (?, ?, ?, ?)",
      teamId,
      personId,
      duty,
      kept.get(duty) ?? now,
    );
}

type Game = {
  id: string;
  team_id: string;
  starts_at: number;
  time_zone: string | null;
  status: string;
  archived_at: number | null;
};
type Held = {
  duty: Duty;
  person_id: string | null;
  counted: number;
  set_by: string;
  version: number;
};

const findGame = (sql: Sql, gameId: string): Game => {
  const game = sql
    .exec<Game>(
      "SELECT id, team_id, starts_at, time_zone, status, archived_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  return game;
};

/** Duties are open while the game is scheduled and has not started. */
const open = (game: Game, now: number) =>
  game.status === "scheduled" && !game.archived_at && now < game.starts_at;

/** The first moment that is too far ahead: midnight, `DUTY_ASSIGN_BEFORE + 1` calendar days after today's. */
const horizon = (game: Game, now: number) =>
  Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(game.time_zone ?? ZONE)
    .startOfDay()
    .add({ days: DUTY_ASSIGN_BEFORE + 1 }).epochMilliseconds / 1000;

const heldRows = (sql: Sql, gameId: string): Held[] =>
  sql
    .exec<Held>(
      "SELECT duty, person_id, counted, set_by, version FROM game_duties WHERE game_id = ?",
      gameId,
    )
    .toArray();

/** Who holds each of the team's duties for a game, in the fixed order; null while nobody does. */
export function gameDuties(
  sql: Sql,
  gameId: string,
): { duty: Duty; personId: string | null }[] {
  const game = findGame(sql, gameId);
  const rows = new Map(heldRows(sql, gameId).map((row) => [row.duty, row]));
  return dutiesOn(sql, game.team_id).map((duty) => ({
    duty,
    personId: rows.get(duty)?.person_id ?? null,
  }));
}

/** The duty a person holds for a game; null when none. Several holds give the first in the fixed order. */
export const dutyOf = (
  sql: Sql,
  gameId: string,
  personId: string,
): Duty | null =>
  gameDuties(sql, gameId).find((row) => row.personId === personId)?.duty ??
  null;

const PASS = "pass:";
const ROTATION = "rotation";
/** Who has passed a duty for this game, kept in the row's `set_by`. */
const passers = (setBy: string) =>
  setBy.startsWith(PASS) ? setBy.slice(PASS.length).split(",") : [];
/** A row the rotation may fill: nobody set it by hand. */
const rotating = (row: Held) =>
  row.set_by === ROTATION || row.set_by.startsWith(PASS);

/**
 * The next holder: an opted-in member who is seated, has not passed, and has the fewest counted turns on this team,
 * then the oldest last turn (never held first), then the name.
 */
function nextHolder(
  sql: Sql,
  game: Game,
  duty: Duty,
  skip: string[],
  now: number,
): string | null {
  const seats = seated(sql, game.id);
  const turns = new Map(
    sql
      .exec<{ person_id: string; turns: number; last: number }>(
        `SELECT d.person_id, COUNT(*) AS turns, MAX(g.starts_at) AS last
           FROM game_duties d JOIN games g ON g.id = d.game_id
           WHERE g.team_id = ? AND d.duty = ? AND d.counted = 1 AND d.person_id IS NOT NULL
             AND (g.status IN ('final', 'forfeit')
               OR (g.status = 'scheduled' AND g.archived_at IS NULL AND g.starts_at > ? AND (g.starts_at, g.id) < (?, ?)))
             AND d.game_id <> ?
           GROUP BY d.person_id`,
        game.team_id,
        duty,
        now,
        game.starts_at,
        game.id,
        game.id,
      )
      .toArray()
      .map((row) => [row.person_id, row]),
  );
  const candidates = sql
    .exec<{ person_id: string; name: string }>(
      "SELECT o.person_id, p.name FROM duty_optins o JOIN people p ON p.id = o.person_id WHERE o.team_id = ? AND o.duty = ?",
      game.team_id,
      duty,
    )
    .toArray()
    .filter((c) => seats.has(c.person_id) && !skip.includes(c.person_id));
  candidates.sort(
    (a, b) =>
      (turns.get(a.person_id)?.turns ?? 0) -
        (turns.get(b.person_id)?.turns ?? 0) ||
      (turns.get(a.person_id)?.last ?? 0) -
        (turns.get(b.person_id)?.last ?? 0) ||
      a.name.localeCompare(b.name) ||
      a.person_id.localeCompare(b.person_id),
  );
  return candidates[0]?.person_id ?? null;
}

/** Held until the team tick sets a send time, like the other change DMs. */
const HOLD = 4_102_444_800_000;
/** The handover DM: one per change of holder (the row's version), so a repeat queues nothing new. */
export const dutyNoticeId = (
  gameId: string,
  duty: Duty,
  version: number,
  userId: string,
) => `game:${gameId}:duty:${duty}:${version}:${userId}`;

function queueHandover(
  sql: Sql,
  gameId: string,
  duty: Duty,
  personId: string,
  version: number,
) {
  for (const { discord_id } of sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray())
    enqueueNotice(
      { sql },
      {
        id: dutyNoticeId(gameId, duty, version, discord_id),
        userId: discord_id,
        module: "team",
        at: HOLD,
        message: { allowed_mentions: noMentions },
      },
    );
}

/** Puts `personId` on a duty row (null leaves it open), bumping its version and telling the new holder. */
function give(
  sql: Sql,
  game: Game,
  duty: Duty,
  personId: string | null,
  setBy: string,
  now: number,
) {
  const version =
    (sql
      .exec<{ version: number }>(
        "SELECT version FROM game_duties WHERE game_id = ? AND duty = ?",
        game.id,
        duty,
      )
      .toArray()[0]?.version ?? 0) + 1;
  sql.exec(
    `INSERT INTO game_duties (game_id, duty, person_id, counted, set_by, set_at, version) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(game_id, duty) DO UPDATE SET person_id = excluded.person_id, counted = excluded.counted,
       set_by = excluded.set_by, set_at = excluded.set_at, version = excluded.version`,
    game.id,
    duty,
    personId,
    personId ? 1 : 0,
    setBy,
    now,
    version,
  );
  if (personId) queueHandover(sql, game.id, duty, personId, version);
}

/** The holder gives the duty to the next in the rotation without costing their turn: they hold no row, so none counts for them. */
function pass(sql: Sql, game: Game, row: Held, now: number) {
  const skip = [
    ...passers(row.set_by),
    ...(row.person_id ? [row.person_id] : []),
  ];
  give(
    sql,
    game,
    row.duty,
    nextHolder(sql, game, row.duty, skip, now),
    `${PASS}${skip.join(",")}`,
    now,
  );
}

/**
 * Gives every duty the team has on a holder, for a game that is open and starts within `DUTY_ASSIGN_BEFORE` days
 * (to midnight in the game's time zone). A holder who is no longer playing passes the duty on; an open duty is filled
 * once someone qualifies. Never replaces a valid holder, so a second run changes nothing. In the caller's transaction.
 */
export function assignDuties(sql: Sql, gameId: string, now: number) {
  const game = findGame(sql, gameId);
  if (!open(game, now) || game.starts_at >= horizon(game, now)) return;
  const rows = new Map(heldRows(sql, gameId).map((row) => [row.duty, row]));
  const seats = seated(sql, gameId);
  for (const duty of dutiesOn(sql, game.team_id)) {
    const row = rows.get(duty);
    if (!row) {
      give(
        sql,
        game,
        duty,
        nextHolder(sql, game, duty, [], now),
        ROTATION,
        now,
      );
    } else if (row.person_id && !seats.has(row.person_id)) {
      pass(sql, game, row, now);
    } else if (!row.person_id && rotating(row)) {
      const next = nextHolder(sql, game, duty, passers(row.set_by), now);
      if (next) give(sql, game, duty, next, row.set_by, now);
    }
  }
}

/** The games the sweep gives duties for: open, starting within the window, on a team with a duty on. Empty before the team schema is in place. */
export function dutyGames(sql: Sql, now: number): string[] {
  const tables = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('games', 'team_duties')",
    )
    .one().n;
  if (tables < 2) return [];
  return sql
    .exec<{ id: string }>(
      `SELECT id FROM games WHERE status = 'scheduled' AND archived_at IS NULL AND starts_at > ? AND starts_at < ?
         AND team_id IN (SELECT team_id FROM team_duties) ORDER BY starts_at, id`,
      now,
      // The widest zone offset a game can have; assignDuties applies the exact edge.
      now + (DUTY_ASSIGN_BEFORE + 2) * 86400,
    )
    .toArray()
    .map((row) => row.id);
}

/** Gives duties for every game in the window, in the caller's transaction. Safe to run again. */
export function settleDuties(sql: Sql, now: number) {
  for (const id of dutyGames(sql, now)) assignDuties(sql, id, now);
}

/** A Captain or Alternate sets who holds a duty for a game, or leaves it open with null. */
export function setDuty(
  sql: Sql,
  who: Pick<Answerer, "personId" | "rank">,
  gameId: string,
  duty: Duty,
  personId: string | null,
  now: number,
) {
  const game = findGame(sql, gameId);
  const rank = who.rank(game.team_id);
  if (rank !== "captain" && rank !== "alternate") throw new InputError(CA_ONLY);
  if (!isDuty(duty) || !dutiesOn(sql, game.team_id).includes(duty))
    throw new InputError("That duty is not on for this team.");
  if (!open(game, now)) throw new InputError("This game has started.");
  if (personId && !seated(sql, gameId).has(personId))
    throw new InputError("Only a player who is in can hold a duty.");
  const row = heldRows(sql, gameId).find((r) => r.duty === duty);
  if (
    row &&
    row.person_id === personId &&
    (personId || row.set_by === who.personId)
  )
    return;
  give(sql, game, duty, personId, who.personId, now);
}

/** The holder gives a duty up for this game: the next in the rotation takes it, and the holder keeps their place in line. Pressing it again changes nothing. */
export function cantDoIt(
  sql: Sql,
  personId: string,
  gameId: string,
  duty: Duty,
  now: number,
) {
  const game = findGame(sql, gameId);
  if (!open(game, now)) throw new InputError("This game has started.");
  const row = heldRows(sql, gameId).find((r) => r.duty === duty);
  if (!row || row.person_id !== personId) return;
  pass(sql, game, row, now);
}

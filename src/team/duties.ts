import { Temporal } from "@js-temporal/polyfill";
import { CA_ONLY, DUTY_NAMES } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { InputError } from "../errors";
import { namesOf } from "../people/facts";
import { noMentions } from "../protocol";
import type { Answerer } from "./availability";
import { onGameMerged } from "./league/game-merged";
import { teamMembership } from "./league/matching";
import { seated, seatHolders } from "./waitlist";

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

export const isDuty = (value: unknown): value is Duty =>
  DUTIES.some((duty) => duty === value);
const inOrder = (duties: Iterable<Duty>) => {
  const set = new Set(duties);
  return DUTIES.filter((duty) => set.has(duty));
};
const checked = (duties: readonly string[]): Duty[] => {
  for (const duty of duties)
    if (!isDuty(duty)) throw new InputError("Choose a duty.");
  return inOrder(duties as Duty[]);
};

/** The server default, kept under this team id the way `team_game_settings` keeps its own. */
const DEFAULT_TEAM = "*";

/** Whether a team has a setting of its own; its rows are then the whole answer, even when there are none. */
const hasOwn = (sql: Sql, teamId: string) =>
  sql.exec("SELECT 1 FROM team_duty_own WHERE team_id = ?", teamId).toArray()
    .length > 0;

/**
 * The duties a team has turned on, in the fixed order: its own rows when it has a setting of its own (even none),
 * else the server default, so a team made later inherits what the default says.
 */
export const dutiesOn = (sql: Sql, teamId: string): Duty[] => {
  const rows = (id: string) =>
    sql
      .exec<{ duty: Duty }>(
        "SELECT duty FROM team_duties WHERE team_id = ?",
        id,
      )
      .toArray()
      .map((row) => row.duty);
  return inOrder(
    teamId === DEFAULT_TEAM || hasOwn(sql, teamId)
      ? rows(teamId)
      : rows(DEFAULT_TEAM),
  );
};

/** (team_id, duty) of every duty that is on, with the default applied to teams that have no setting of their own. */
export const EFFECTIVE_DUTIES = `(SELECT team_id, duty FROM team_duties WHERE team_id <> '*'
    AND EXISTS (SELECT 1 FROM team_duty_own o WHERE o.team_id = team_duties.team_id)
  UNION ALL SELECT t.id, d.duty FROM teams t JOIN team_duties d ON d.team_id = '*'
    WHERE NOT EXISTS (SELECT 1 FROM team_duty_own o WHERE o.team_id = t.id))`;

/** A duty off for a team leaves the games that have not started, with its holders and unsent handover DMs. */
function clearFutureHolders(sql: Sql, teamId: string, duty: Duty, now: number) {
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
      "DELETE FROM notices WHERE substr(id, 1, length(?1)) = ?1",
      `game:${id}:duty:${duty}:`,
    );
  }
}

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
    clearFutureHolders(sql, teamId, duty, now);
  sql.exec("DELETE FROM team_duties WHERE team_id = ?", teamId);
  sql.exec("INSERT OR IGNORE INTO team_duty_own (team_id) VALUES (?)", teamId);
  for (const duty of next)
    sql.exec(
      "INSERT INTO team_duties (team_id, duty) VALUES (?, ?)",
      teamId,
      duty,
    );
}

/**
 * The dashboard's duties: the server default. A team with no rows of its own follows it; a team with its own rows
 * gets only the change (a duty added or removed), so what a team set for itself is never wiped. Turning a duty
 * off clears its future holders in each team that had it on. In the caller's transaction.
 */
export function saveDefaultDuties(
  sql: Sql,
  duties: Duty[],
  now = Math.floor(Date.now() / 1000),
) {
  const next = checked(duties);
  const before = dutiesOn(sql, DEFAULT_TEAM);
  const added = next.filter((d) => !before.includes(d));
  const removed = before.filter((d) => !next.includes(d));
  for (const { id } of sql
    .exec<{ id: string }>("SELECT id FROM teams")
    .toArray()) {
    const own = hasOwn(sql, id);
    for (const duty of removed) {
      if (!dutiesOn(sql, id).includes(duty)) continue;
      clearFutureHolders(sql, id, duty, now);
      if (own)
        sql.exec(
          "DELETE FROM team_duties WHERE team_id = ? AND duty = ?",
          id,
          duty,
        );
    }
    if (own)
      for (const duty of added)
        sql.exec(
          "INSERT OR IGNORE INTO team_duties (team_id, duty) VALUES (?, ?)",
          id,
          duty,
        );
  }
  sql.exec("DELETE FROM team_duties WHERE team_id = ?", DEFAULT_TEAM);
  for (const duty of next)
    sql.exec(
      "INSERT INTO team_duties (team_id, duty) VALUES (?, ?)",
      DEFAULT_TEAM,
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

/** Changes one duty or replaces the team's selection inside the caller's transaction. */
export function saveDutyOptIns(
  sql: Sql,
  personId: string,
  teamId: string,
  selection: string[] | { duty: Duty; on: boolean },
  now: number,
) {
  const held = new Set(
    sql
      .exec<{ duty: Duty }>(
        "SELECT duty FROM duty_optins WHERE team_id = ? AND person_id = ?",
        teamId,
        personId,
      )
      .toArray()
      .map((row) => row.duty),
  );
  const next = new Set(Array.isArray(selection) ? checked(selection) : held);
  if (!Array.isArray(selection)) {
    if (selection.on) next.add(selection.duty);
    else next.delete(selection.duty);
  }
  if (
    next.size &&
    !teamMembership(sql, teamId).some((m) => m.personId === personId)
  )
    throw new InputError("That player is not on this team.");

  // Keeping an existing row preserves its place in the rotation.
  for (const duty of held)
    if (!next.has(duty))
      sql.exec(
        "DELETE FROM duty_optins WHERE team_id = ? AND person_id = ? AND duty = ?",
        teamId,
        personId,
        duty,
      );
  for (const duty of next)
    if (!held.has(duty))
      sql.exec(
        "INSERT INTO duty_optins (team_id, person_id, duty, at) VALUES (?, ?, ?, ?)",
        teamId,
        personId,
        duty,
        now,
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
  skipped: number;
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

/** The moment a game enters the assignment window: midnight in its zone, `DUTY_ASSIGN_BEFORE` calendar days before its own date. The same edge `horizon` draws. */
const opensAt = (game: Pick<Game, "starts_at" | "time_zone">) =>
  Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
    .toZonedDateTimeISO(game.time_zone ?? ZONE)
    .startOfDay()
    .subtract({ days: DUTY_ASSIGN_BEFORE }).epochMilliseconds / 1000;

const heldRows = (sql: Sql, gameId: string): Held[] =>
  sql
    .exec<Held>(
      "SELECT duty, person_id, counted, set_by, version, skipped FROM game_duties WHERE game_id = ?",
      gameId,
    )
    .toArray();

/** The duties nobody brings to this game. */
export const skippedDuties = (sql: Sql, gameId: string): Duty[] =>
  inOrder(
    heldRows(sql, gameId).flatMap((row) => (row.skipped ? [row.duty] : [])),
  );

/** Who holds each of the team's duties for a game, in the fixed order; null while nobody does. A skipped duty is left out. */
export function gameDuties(
  sql: Sql,
  gameId: string,
): { duty: Duty; personId: string | null }[] {
  const game = findGame(sql, gameId);
  const rows = new Map(heldRows(sql, gameId).map((row) => [row.duty, row]));
  return dutiesOn(sql, game.team_id)
    .filter((duty) => !rows.get(duty)?.skipped)
    .map((duty) => ({ duty, personId: rows.get(duty)?.person_id ?? null }));
}

/** Every duty a person holds for a game, in the fixed duty order; empty when none. */
export const dutiesOf = (sql: Sql, gameId: string, personId: string): Duty[] =>
  gameDuties(sql, gameId)
    .filter((row) => row.personId === personId)
    .map((row) => row.duty);

type Assignment = { duty: Duty; version: number; setAt: number };

/** A person's assignments in duty order. A handover changes the version even if
 * the same person takes the duty back before the next read. */
export function dutiesHeldBy(
  sql: Sql,
  games: readonly { id: string; team_id: string }[],
  personId: string,
): Map<string, Assignment[]> {
  const out = new Map<string, Assignment[]>();
  if (games.length === 0) return out;
  const mine = new Map<string, Map<Duty, Assignment>>();
  for (const row of sql
    .exec<{ game_id: string; duty: Duty; version: number; set_at: number }>(
      `SELECT game_id, duty, version, set_at FROM game_duties WHERE person_id = ? AND game_id IN (${games.map(() => "?").join(",")})`,
      personId,
      ...games.map((game) => game.id),
    )
    .toArray()) {
    const held = mine.get(row.game_id) ?? new Map<Duty, Assignment>();
    held.set(row.duty, {
      duty: row.duty,
      version: row.version,
      setAt: row.set_at,
    });
    mine.set(row.game_id, held);
  }
  const on = new Map<string, Duty[]>();
  for (const game of games) {
    const held = mine.get(game.id);
    if (!held) continue;
    const duties = on.get(game.team_id) ?? dutiesOn(sql, game.team_id);
    on.set(game.team_id, duties);
    out.set(
      game.id,
      duties.flatMap((duty) => held.get(duty) ?? []),
    );
  }
  return out;
}

const PASS = "pass:";
const ROTATION = "rotation";
/** Marks a passer who left (Out, Maybe, the waitlist) rather than pressing Can't do it. */
const LEFT = "~";
/** Who has passed a duty for this game, kept in the row's `set_by`; one who left is marked, and may take it again if nobody else can. */
const passers = (setBy: string) =>
  setBy.startsWith(PASS) ? setBy.slice(PASS.length).split(",") : [];
/** Whether this person pressed Can't do it on the duty and it has not been set by hand since, so a repeat press is a repeat. */
export const passedBy = (
  sql: Sql,
  gameId: string,
  duty: Duty,
  personId: string,
) => {
  const row = heldRows(sql, gameId).find((r) => r.duty === duty);
  return !!row && passers(row.set_by).includes(personId);
};
/** A row the rotation may fill: nobody set it by hand. */
const rotating = (row: Held) =>
  row.set_by === ROTATION || row.set_by.startsWith(PASS);

/**
 * Each person's turns on a team, by the one rule for what a turn is: a game that was not cancelled or postponed, nor
 * archived without being played, and whose holder it counted for, played or not, earlier or later. `last` is their
 * newest turn, `begun` the newest one whose game has started by `now`. One duty or all of them, and every game or
 * those of a season (`seasonOf`).
 */
export function dutyTurns(
  sql: Sql,
  teamId: string,
  {
    duty,
    except = "",
    season,
    now = 0,
  }: { duty?: Duty; except?: string; season?: SeasonDates; now?: number },
) {
  return new Map(
    sql
      .exec<{
        person_id: string;
        turns: number;
        last: number;
        begun: number | null;
      }>(
        `SELECT d.person_id, COUNT(*) AS turns, MAX(g.starts_at) AS last,
             MAX(CASE WHEN g.starts_at <= ? THEN g.starts_at END) AS begun
           FROM game_duties d JOIN games g ON g.id = d.game_id
           WHERE g.team_id = ? AND (? = '' OR d.duty = ?) AND d.counted = 1 AND d.person_id IS NOT NULL
             AND g.status NOT IN ('cancelled', 'postponed')
             AND (g.archived_at IS NULL OR g.status IN ('final', 'forfeit'))
             AND d.game_id <> ? AND g.starts_at >= ? AND g.starts_at < ?
           GROUP BY d.person_id`,
        now,
        teamId,
        duty ?? "",
        duty ?? "",
        except,
        season?.from ?? 0,
        season?.until ?? Number.MAX_SAFE_INTEGER,
      )
      .toArray()
      .map(({ person_id, ...row }) => [person_id, row]),
  );
}

/** From a season's first game of the team until the first game of the season after it. */
export type SeasonDates = { from: number; until: number };

/**
 * The dates of the season a game is played in: its own league season, else the one that had begun by then. Games
 * added by hand between them belong to it too. Null for a team without a league season; all its games are then one.
 */
export function seasonOf(sql: Sql, gameId: string): SeasonDates | null {
  const game = findGame(sql, gameId);
  const seasons = sql
    .exec<{ first: number; key: string }>(
      `SELECT MIN(starts_at) AS first, provider || ':' || league_ref || ':' || season_ref AS key FROM games
         WHERE team_id = ? AND provider IS NOT NULL AND league_ref IS NOT NULL AND season_ref IS NOT NULL
         GROUP BY key ORDER BY first`,
      game.team_id,
    )
    .toArray();
  if (!seasons.length) return null;
  const at = seasons.findLastIndex(({ first }) => first <= game.starts_at);
  return {
    from: seasons[at]?.first ?? 0,
    until: seasons[at + 1]?.first ?? Number.MAX_SAFE_INTEGER,
  };
}

/**
 * The next holder: an opted-in member who is seated, has not passed, and has the fewest turns of this duty on this team
 * (`dutyTurns`), then the oldest last turn (never held first), then the name. Someone who left (Out) and is In again is
 * chosen only when nobody else qualifies; one who pressed Can't do it never is.
 */
function nextHolder(
  sql: Sql,
  game: Game,
  duty: Duty,
  skip: string[],
  among?: readonly string[],
): string | null {
  const seats = seated(sql, game.id);
  const hard = skip.filter((id) => !id.startsWith(LEFT));
  const left = skip
    .filter((id) => id.startsWith(LEFT))
    .map((id) => id.slice(1));
  const turns = dutyTurns(sql, game.team_id, { duty, except: game.id });
  const candidates = (
    among
      ? among.map((person_id) => ({ person_id }))
      : sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM duty_optins WHERE team_id = ? AND duty = ?",
            game.team_id,
            duty,
          )
          .toArray()
  ).filter((c) => seats.has(c.person_id) && !hard.includes(c.person_id));
  const fresh = candidates.filter((c) => !left.includes(c.person_id));
  const pool = fresh.length ? fresh : candidates;
  const called = namesOf(
    sql,
    pool.map((c) => c.person_id),
  );
  pool.sort(
    (a, b) =>
      (turns.get(a.person_id)?.turns ?? 0) -
        (turns.get(b.person_id)?.turns ?? 0) ||
      (turns.get(a.person_id)?.last ?? 0) -
        (turns.get(b.person_id)?.last ?? 0) ||
      (called.get(a.person_id) ?? "").localeCompare(
        called.get(b.person_id) ?? "",
      ) ||
      a.person_id.localeCompare(b.person_id),
  );
  return pool[0]?.person_id ?? null;
}

/**
 * Whose turn an open duty is, for the Captain who gives it: the one the rotation would choose. A duty is open because
 * nobody who offered can have it, so it is then anybody who is in, in the same order, first those with no other duty.
 */
export function nextUp(sql: Sql, gameId: string, duty: Duty): string | null {
  const game = findGame(sql, gameId);
  const rows = heldRows(sql, gameId);
  const row = rows.find((one) => one.duty === duty);
  const skip = passers(row?.set_by ?? "");
  const busy = new Set(rows.map((one) => one.person_id));
  const seats = [...seated(sql, gameId)];
  const next = nextHolder(sql, game, duty, skip);
  if (next) return next;
  return (
    nextHolder(
      sql,
      game,
      duty,
      skip,
      seats.filter((id) => !busy.has(id)),
    ) ?? nextHolder(sql, game, duty, skip, seats)
  );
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
        ring: "dm.duty",
        startsAt: null,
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
       set_by = excluded.set_by, set_at = excluded.set_at, version = excluded.version, skipped = 0`,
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
function pass(
  sql: Sql,
  game: Game,
  row: Held,
  now: number,
  why: "cant" | "left",
) {
  const skip = [
    ...passers(row.set_by),
    ...(row.person_id ? [`${why === "left" ? LEFT : ""}${row.person_id}`] : []),
  ];
  give(
    sql,
    game,
    row.duty,
    nextHolder(sql, game, row.duty, skip),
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
  const duties = dutiesOn(sql, game.team_id);
  // The zone is read before anything is written, so a game that cannot be placed leaves its duties alone.
  if (
    !duties.length ||
    !open(game, now) ||
    game.starts_at >= horizon(game, now)
  )
    return;
  const rows = new Map(heldRows(sql, gameId).map((row) => [row.duty, row]));
  // A holder whose game date changed is still In and keeps the duty; only one who left it passes it on.
  const holding = seatHolders(sql, gameId);
  const said = answered(sql, gameId);
  for (const duty of duties) {
    const row = rows.get(duty);
    if (!row) {
      give(sql, game, duty, nextHolder(sql, game, duty, []), ROTATION, now);
    } else if (row.person_id && !holding.has(row.person_id)) {
      // Given by hand before they answered: theirs until they say they are not playing.
      if (rotating(row) || said.has(row.person_id))
        pass(sql, game, row, now, "left");
    } else if (!row.person_id && rotating(row)) {
      const next = nextHolder(sql, game, duty, passers(row.set_by));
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
         AND team_id IN (SELECT team_id FROM ${EFFECTIVE_DUTIES}) ORDER BY starts_at, id`,
      now,
      // The widest zone offset a game can have; assignDuties applies the exact edge.
      now + (DUTY_ASSIGN_BEFORE + 2) * 86400,
    )
    .toArray()
    .map((row) => row.id);
}

/**
 * The next moment a game of a team with a duty on enters the assignment window while it has no duty rows yet, epoch
 * seconds; null when none will. A game already in the window is due again DUTY_RETRY from now until the sweep gives it rows,
 * which it does even when nobody can take a duty, so a game that was tried (or whose zone cannot be read) wakes nothing.
 */
/** How long a game already in the window waits before the sweep tries it again, in seconds. */
export const DUTY_RETRY = 300;

export function nextDutyWake(sql: Sql, now: number): number | null {
  const tables = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('games', 'team_duties', 'game_duties')",
    )
    .one().n;
  if (tables < 3) return null;
  let next: number | null = null;
  for (const game of sql
    .exec<Pick<Game, "starts_at" | "time_zone">>(
      `SELECT starts_at, time_zone FROM games
         WHERE status = 'scheduled' AND archived_at IS NULL AND starts_at > ?
           AND EXISTS (SELECT 1 FROM ${EFFECTIVE_DUTIES} td WHERE td.team_id = games.team_id
             AND NOT EXISTS (SELECT 1 FROM game_duties gd WHERE gd.game_id = games.id AND gd.duty = td.duty))`,
      now,
    )
    .toArray())
    try {
      // A game already in the window is tried again after a pause, never at once: a failure that lasts must not spin the alarm.
      const at = Math.max(opensAt(game), now + DUTY_RETRY);
      if (next === null || at < next) next = at;
    } catch {
      // An unreadable zone cannot be assigned either; it is not woken for.
    }
  return next;
}

/** Gives duties for every game in the window, in the caller's transaction. Safe to run again. */
export function settleDuties(sql: Sql, now: number) {
  for (const id of dutyGames(sql, now)) assignDuties(sql, id, now);
}

/** The game, for a Captain or Alternate changing one of its duties before it starts. */
function editable(
  sql: Sql,
  who: Pick<Answerer, "rank">,
  gameId: string,
  duty: Duty,
  now: number,
) {
  const game = findGame(sql, gameId);
  const rank = who.rank(game.team_id);
  if (rank !== "captain" && rank !== "alternate") throw new InputError(CA_ONLY);
  if (!isDuty(duty) || !dutiesOn(sql, game.team_id).includes(duty))
    throw new InputError("That duty is not on for this team.");
  if (!open(game, now)) throw new InputError("This game has started.");
  return game;
}

/**
 * A Captain or Alternate skips a duty for one game, or takes the skip back. Skipping frees the holder and costs nobody
 * a turn; taking it back returns the duty to the rotation. Repeating either changes nothing.
 */
export function skipDuty(
  sql: Sql,
  who: Pick<Answerer, "personId" | "rank">,
  gameId: string,
  duty: Duty,
  skipped: boolean,
  now: number,
) {
  const game = editable(sql, who, gameId, duty, now);
  const row = heldRows(sql, gameId).find((r) => r.duty === duty);
  if (!!row?.skipped === skipped) return;
  give(sql, game, duty, null, skipped ? who.personId : ROTATION, now);
  if (skipped)
    sql.exec(
      "UPDATE game_duties SET skipped = 1 WHERE game_id = ? AND duty = ?",
      gameId,
      duty,
    );
  else assignDuties(sql, gameId, now);
  // The cached game read counts the duties.
  sql.exec(
    "UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = ?",
    gameId,
  );
}

/** Who has answered for a game, whatever the answer. */
const answered = (sql: Sql, gameId: string) =>
  new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ?",
        gameId,
      )
      .toArray()
      .map((row) => row.person_id),
  );

/** Who may be given a duty by hand: the players who are in; while nobody is, the team's players who have not answered. */
export function mayHold(sql: Sql, gameId: string): Set<string> {
  const seats = seated(sql, gameId);
  if (seats.size) return seats;
  const said = answered(sql, gameId);
  return new Set(
    teamMembership(sql, findGame(sql, gameId).team_id)
      .filter((m) => m.discord || m.league || m.manual)
      .map((m) => m.personId)
      .filter((id) => !said.has(id)),
  );
}

/** A Captain or Alternate sets who holds a duty for a game, or leaves it open with null. Either undoes a skip. */
export function setDuty(
  sql: Sql,
  who: Pick<Answerer, "personId" | "rank">,
  gameId: string,
  duty: Duty,
  personId: string | null,
  now: number,
) {
  const game = editable(sql, who, gameId, duty, now);
  if (personId && !mayHold(sql, gameId).has(personId))
    throw new InputError("Only a player who is in can hold a duty.");
  const row = heldRows(sql, gameId).find((r) => r.duty === duty);
  if (
    row &&
    !row.skipped &&
    row.person_id === personId &&
    (personId || row.set_by === who.personId)
  )
    return;
  give(sql, game, duty, personId, who.personId, now);
}

/** Which change of a game's duty was shown; 0 for one nobody has touched. */
export const dutyVersion = (sql: Sql, gameId: string, duty: Duty): number =>
  heldRows(sql, gameId).find((row) => row.duty === duty)?.version ?? 0;

/**
 * A player takes an open duty for themselves. It takes no person id: the taker is whoever is asking. Everything is
 * checked in the transaction of the write; of two at once the first gets it, and pressing again changes nothing.
 */
export function takeDuty(
  sql: Sql,
  who: Answerer,
  gameId: string,
  duty: Duty,
  version: number,
  now: number,
) {
  const game = findGame(sql, gameId);
  if (!who.onTeam(game.team_id, who.personId))
    throw new InputError("Only this team’s players can take its duties.");
  if (!open(game, now)) throw new InputError("This game has started.");
  if (!dutiesOn(sql, game.team_id).includes(duty))
    throw new InputError("That duty is not on for this team.");
  if (!seated(sql, gameId).has(who.personId))
    throw new InputError("Only a player who is in can hold a duty.");
  const row = heldRows(sql, gameId).find((r) => r.duty === duty);
  const thing = DUTY_NAMES[duty].toLowerCase();
  if (row?.skipped)
    throw new InputError(`Nobody brings ${thing} to this game.`);
  if (row?.person_id === who.personId) return;
  if (row?.person_id)
    throw new InputError(
      `${namesOf(sql, [row.person_id]).get(row.person_id) ?? "Player"} already has ${thing}.`,
    );
  if ((row?.version ?? 0) !== version)
    throw new InputError("This duty changed. Look again.");
  give(sql, game, duty, who.personId, who.personId, now);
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
  pass(sql, game, row, now, "cant");
}

// A merged game keeps the survivor's holder for a duty both had; the duties are then given again for the answers that moved.
// It runs last: who holds a seat is read from the answers, the sub asks and the suspension rows, which must have moved.
onGameMerged(
  "game_duties",
  (sql, from, to, now) => {
    sql.exec(
      "UPDATE OR IGNORE game_duties SET game_id = ? WHERE game_id = ?",
      to,
      from,
    );
    sql.exec("DELETE FROM game_duties WHERE game_id = ?", from);
    assignDuties(sql, to, now);
  },
  {
    tables: ["game_duties"],
    after: ["availability", "seats", "sub_asks", "suspension_games"],
  },
);

/**
 * How many will come to a game. Each look before a game is written down and counted after it; each night every team's
 * counts are made anew from the records, so a corrected mark or a removed person corrects them.
 */
import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import { isReviewGuild } from "../../core/review-scope";
import { isSnowflake } from "../../protocol";
import { DEFAULT_TIMEZONE } from "../../zones";
import { suspendedAmong } from "../eligibility";
import { onGameMerged } from "../league/game-merged";
import { sheetKeyOf } from "../league/sheet-key";
import { playoffCounters } from "../playoff";
import { teamPlayerKinds } from "../positions";
import { seasonKey } from "../rules/resolve";
import { acceptedSpot } from "../sub-seat";
import { maximums } from "../waitlist";
import { teamMemberIds } from "../whos-in";
import {
  addExams,
  type Counted,
  examOf,
  holds,
  noExam,
  TEAM_GAMES,
  teamSilent,
} from "./exam";
import {
  addCounts,
  type Counts,
  capped,
  type Kind,
  LOOKS,
  type Look,
  lookAt,
  shares,
  willOf,
} from "./model";
import { type LookTotals, POOL_FORMAT, type Pool } from "./pool";

type Sql = Pick<SqlStorage, "exec">;

const DAY = 86_400;
/** Games learned from and examined. */
const WINDOW_DAYS = 400;
const RECENT_DAYS = 60;
/** A look missed by more than this is not written. */
const LATE = 3 * 3600;
const NIGHT_HOUR = 4;
/** Teams counted in one tick. */
const BATCH = 5;
/** Totals of the other servers older than this are no longer used, and nothing is said. */
export const POOL_DAYS = 14;
/** A team is quiet about somebody who neither answered nor was marked in this many of its games. */
const QUIET_GAMES = 5;
/** The last games whose turnout is the plain average. */
const AVERAGE_GAMES = 8;
const FEWEST_PEOPLE = 5;
/** The row of `who_comes` that holds the pool's last totals and the verdict of each look. */
const ALL = "";
const NIGHT_KEY = "who-comes:night";
const RETRY_KEY = "who-comes:retry";

const present = (sql: Sql) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'who_comes'").toArray()
    .length > 0;

type Game = {
  id: string;
  team_id: string;
  kind: "game" | "playoff";
  status: string;
  starts_at: number;
  ends_at: number;
  moved_at: number | null;
  local_date: string;
  provider: string | null;
  league_ref: string | null;
  season_ref: string | null;
  game_ref: string | null;
  roll_call_confirmed_at: number | null;
};
type Mark = {
  status: string;
  disagreement: string | null;
  resolved_at: number | null;
};
type Answered = { status: string; source: string; at: number };

const key = (gameId: string, personId: string) => `${gameId} ${personId}`;
const wasThere = (mark: Mark) =>
  mark.status === "here" || mark.status === "late";
const disputed = (mark: Mark) =>
  mark.disagreement !== null && mark.resolved_at === null;

/** What a team's records hold, read once. */
function records(sql: Sql, teamId: string) {
  const games = sql
    .exec<Game>(
      `SELECT id, team_id, kind, status, starts_at, ends_at, moved_at, local_date, provider, league_ref, season_ref,
         game_ref, roll_call_confirmed_at FROM games
       WHERE team_id = ? AND kind IN ('game','playoff') AND archived_at IS NULL
         AND status NOT IN ('cancelled','postponed','forfeit') ORDER BY starts_at, id`,
      teamId,
    )
    .toArray();
  const members = new Set(teamMemberIds(sql, teamId));
  const kinds = teamPlayerKinds(sql, teamId);
  /** When the team first knew of somebody: added, first answer or first mark. */
  const since = new Map<string, number>();
  const sign = (personId: string, at: number) => {
    const found = since.get(personId);
    if (found === undefined || at < found) since.set(personId, at);
  };
  for (const row of sql
    .exec<{ person_id: string; added_at: number }>(
      "SELECT person_id, added_at FROM team_players WHERE team_id = ?",
      teamId,
    )
    .toArray())
    sign(row.person_id, row.added_at);
  const answers = new Map<string, Answered[]>();
  for (const row of sql
    .exec<Answered & { game_id: string; person_id: string }>(
      `SELECT l.game_id, l.person_id, l.status, l.source, l.at FROM availability_log l
       JOIN games g ON g.id = l.game_id WHERE g.team_id = ? ORDER BY l.at, l.id`,
      teamId,
    )
    .toArray()) {
    sign(row.person_id, row.at);
    const at = key(row.game_id, row.person_id);
    answers.set(at, [...(answers.get(at) ?? []), row]);
  }
  const marks = new Map<string, Mark>();
  for (const row of sql
    .exec<Mark & { game_id: string; person_id: string; recorded_at: number }>(
      `SELECT a.game_id, a.person_id, a.status, a.disagreement, a.resolved_at, a.recorded_at FROM attendance a
       JOIN games g ON g.id = a.game_id WHERE g.team_id = ? AND a.status IS NOT NULL`,
      teamId,
    )
    .toArray()) {
    sign(row.person_id, row.recorded_at);
    marks.set(key(row.game_id, row.person_id), row);
  }
  const guests = new Set<string>();
  const subs = new Set<string>();
  /** Answers that still stand, and those of them that wait for a place. */
  const held = new Set<string>();
  const waiting = new Set<string>();
  /** Answers that stand at Maybe or Out: whatever place they waited for is forgotten. */
  const left = new Set<string>();
  /** Games where the records show a wait: an answer waiting, or moved up. */
  const queued = new Set<string>();
  for (const row of sql
    .exec<{
      game_id: string;
      person_id: string;
      status: string;
      guest: number;
      wait_seq: number | null;
      moved_up_at: number | null;
    }>(
      `SELECT a.game_id, a.person_id, a.status, a.guest, a.wait_seq, a.moved_up_at
       FROM availability a JOIN games g ON g.id = a.game_id
       WHERE g.team_id = ?`,
      teamId,
    )
    .toArray()) {
    const at = key(row.game_id, row.person_id);
    held.add(at);
    if (row.wait_seq !== null) waiting.add(at);
    if (row.status !== "in") left.add(at);
    if (row.wait_seq !== null || row.moved_up_at !== null)
      queued.add(row.game_id);
    if (!row.guest) continue;
    guests.add(at);
    // Somebody from outside counts only in the games they answered.
    if (!members.has(row.person_id)) subs.add(row.person_id);
  }
  const suspended = new Set(
    sql
      .exec<{ game_id: string; person_id: string }>(
        `SELECT s.game_id, s.person_id FROM suspension_games s JOIN games g ON g.id = s.game_id
         WHERE g.team_id = ? AND s.state = 'served'`,
        teamId,
      )
      .toArray()
      .map((row) => key(row.game_id, row.person_id)),
  );
  const goalie = (gameId: string, personId: string) =>
    ((guests.has(key(gameId, personId))
      ? acceptedSpot(sql, gameId, personId)?.kind
      : undefined) ?? kinds.get(personId)) === "goalie";
  return {
    games,
    members,
    since,
    answers,
    marks,
    guests,
    subs,
    held,
    waiting,
    left,
    queued,
    most: maximums(sql, teamId).skaters,
    suspended,
    goalie,
  };
}
type Records = ReturnType<typeof records>;

/** Neither an answer nor a mark in the team's last five games before `at`; nobody is quiet before there are five. */
function quietAt(data: Records, at: number, gameId: string) {
  const last = data.games
    .filter((game) => game.starts_at < at && game.id !== gameId)
    .slice(-QUIET_GAMES);
  return (personId: string) =>
    last.length === QUIET_GAMES &&
    !last.some((game) => {
      const found = key(game.id, personId);
      return (
        data.marks.has(found) ||
        data.answers.get(found)?.some((answer) => answer.at <= at)
      );
    });
}

type Seat = { personId: string; kind: Kind };

/** The team's skaters and everybody who answered, with the answer that stood at `at`. */
function crowdThen(data: Records, game: Game, at: number): Seat[] {
  const quiet = quietAt(data, at, game.id);
  const out: Seat[] = [];
  /** When each In that stood at `at` was first given, without a Maybe or Out since. */
  const began = new Map<string, number>();
  for (const [personId, first] of data.since) {
    const found = key(game.id, personId);
    if (first > at || data.goalie(game.id, personId)) continue;
    if (data.suspended.has(found)) continue;
    const last = data.answers.get(found)?.findLast((one) => one.at <= at);
    // Time away that was taken back leaves its line in the log and no answer.
    const answer =
      last?.source === "away" && !data.held.has(found) ? undefined : last;
    // After a date change an earlier answer is none until it is given again; time away stands.
    const stale =
      answer !== undefined &&
      answer.source !== "away" &&
      game.moved_at !== null &&
      game.moved_at <= at &&
      answer.at < game.moved_at;
    const kind: Kind =
      !answer || stale
        ? "none"
        : answer.status === "in" && data.guests.has(found)
          ? "sub"
          : (answer.status as Kind);
    if (kind === "none" && (data.subs.has(personId) || quiet(personId)))
      continue;
    // A waitlisted In does not come.
    if ((kind === "in" || kind === "sub") && data.waiting.has(found)) continue;
    if (kind === "in" || kind === "sub") {
      const log = data.answers.get(found)?.filter((one) => one.at <= at) ?? [];
      const since = log[log.findLastIndex((one) => one.status !== "in") + 1];
      if (since) began.set(personId, since.at);
    }
    out.push({ personId, kind });
  }
  const { most } = data;
  if (most === null || !data.queued.has(game.id)) return out;
  // Somebody who has since left kept no mark of a wait: they waited if the places were taken before their In.
  return out.filter(({ personId, kind }) => {
    const mine = began.get(personId);
    return (
      kind !== "in" ||
      mine === undefined ||
      !data.left.has(key(game.id, personId)) ||
      [...began.values()].filter((other) => other < mine).length < most
    );
  });
}

/** The sheet of the team's side of a game: its dressed skaters and whether the whole of it is in. */
function sheetOf(sql: Sql, game: Game) {
  const sheet = sheetKeyOf(game);
  const found = sql
    .exec<{ lines: number; skaters: number }>(
      `SELECT COUNT(*) AS lines, COALESCE(SUM(goalie = 0), 0) AS skaters FROM game_player_stats
       WHERE provider = ?1 AND league_ref = ?2 AND game_ref = ?3 AND (league_team_ref = ?4 OR league_team_ref IN
         (SELECT league_team_ref FROM team_league_links WHERE team_id = ?4 AND provider = ?1 AND league_ref = ?2))`,
      ...sheet,
      game.team_id,
    )
    .one();
  const held = sql
    .exec(
      "SELECT 1 FROM league_review WHERE kind IN ('dressed','sheet') AND game_id = ? AND decision IS NULL LIMIT 1",
      game.id,
    )
    .toArray().length;
  return {
    complete: found.lines > 0 && !held,
    skaters: found.skaters,
    sheet,
  };
}

/** How the game turned out: the total of skaters who came, or null, and whether one person did, or null when unknown. */
function outcome(sql: Sql, data: Records, game: Game) {
  const { complete, skaters, sheet } = sheetOf(sql, game);
  const confirmed = game.roll_call_confirmed_at !== null;
  const linked = new Set(
    complete
      ? sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM player_league_links WHERE provider = ? AND league_ref = ? AND conflict IS NULL",
            sheet[0],
            sheet[1],
          )
          .toArray()
          .map((row) => row.person_id)
      : [],
  );
  const came = (personId: string): boolean | null => {
    const mark = data.marks.get(key(game.id, personId));
    if (mark && disputed(mark)) return null;
    if (mark && wasThere(mark)) return true;
    return confirmed || linked.has(personId) ? false : null;
  };
  let total: number | null = null;
  if (complete) total = skaters;
  else if (confirmed)
    total = [...data.marks].filter(([found, mark]) => {
      const [gameId = "", personId = ""] = found.split(" ");
      return (
        gameId === game.id &&
        wasThere(mark) &&
        !disputed(mark) &&
        !data.goalie(gameId, personId)
      );
    }).length;
  return { total: game.status === "final" ? total : null, came };
}

type Past = {
  game: Game;
  total: number | null;
  looks: Record<Look, { crowd: Seat[]; counts: Counts }>;
};

/** The team's finished games of the window: who stood how at each look, and what came of it. */
function history(sql: Sql, data: Records, now: number): Past[] {
  return data.games
    .filter(
      (game) =>
        game.status === "final" && game.starts_at >= now - WINDOW_DAYS * DAY,
    )
    .map((game) => {
      const { total, came } = outcome(sql, data, game);
      const looks = {} as Past["looks"];
      for (const look of LOOKS) {
        const crowd = crowdThen(data, game, game.starts_at - look * 3600);
        const counts: Counts = {};
        for (const { personId, kind } of crowd) {
          const did = came(personId);
          if (did === null) continue;
          const [n, yes] = counts[kind] ?? [0, 0];
          counts[kind] = [n + 1, yes + (did ? 1 : 0)];
        }
        looks[look] = { crowd, counts };
      }
      return { game, total, looks };
    });
}

/** The team's average turnout over its last games over by `at`, or `otherwise` with none. */
function averageOf(past: readonly Past[], at: number, otherwise: number) {
  const totals = past
    .filter((one) => one.total !== null && one.game.ends_at <= at)
    .slice(-AVERAGE_GAMES)
    .map((one) => one.total as number);
  return totals.length
    ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length)
    : otherwise;
}

/** Stored games, once, in order: each from the team's earlier games and the hand start only. */
function replay(sql: Sql, teamId: string, past: readonly Past[]) {
  const max = maximums(sql, teamId).skaters;
  for (const { game, total, looks } of past)
    for (const look of LOOKS) {
      const at = game.starts_at - look * 3600;
      const own = past
        .filter((one) => one.game.ends_at <= at)
        .reduce((sum, one) => addCounts(sum, one.looks[look].counts), {});
      const crowd = looks[look].crowd;
      const ins = crowd.filter(
        (s) => s.kind === "in" || s.kind === "sub",
      ).length;
      sql.exec(
        `INSERT OR IGNORE INTO who_comes_looks (game_id, team_id, look, at, will, ins, average, came)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        game.id,
        teamId,
        look,
        at,
        willOf(
          crowd.map((seat) => seat.kind),
          shares(own, {}),
          max,
        ),
        ins,
        averageOf(past, at, ins),
        total,
      );
    }
}

type Row = {
  format: number;
  counted_at: number;
  counts: string;
  silent: number;
};
type Stored = { looks: Partial<Record<Look, LookTotals>> };
type All = {
  pool?: Pool;
  poolAt?: number;
  verdict: Partial<Record<Look, boolean>>;
};

const rowOf = (sql: Sql, teamId: string) =>
  sql
    .exec<Row>(
      "SELECT format, counted_at, counts, silent FROM who_comes WHERE team_id = ? AND format = ?",
      teamId,
      POOL_FORMAT,
    )
    .toArray()[0];

const put = (
  sql: Sql,
  teamId: string,
  now: number,
  counts: Stored | All,
  silent: number,
) =>
  sql.exec(
    "INSERT OR REPLACE INTO who_comes (team_id, format, counted_at, counts, silent) VALUES (?, ?, ?, ?, ?)",
    teamId,
    POOL_FORMAT,
    now,
    JSON.stringify(counts),
    silent,
  );

/** Looks of games that will not be played go; those of a moved game not yet counted are written again. */
function dropLooks(sql: Sql) {
  sql.exec(`DELETE FROM who_comes_looks WHERE game_id IN
    (SELECT id FROM games WHERE status IN ('cancelled','forfeit') OR archived_at IS NOT NULL)`);
  sql.exec(
    `DELETE FROM who_comes_looks WHERE came IS NULL AND EXISTS (SELECT 1 FROM games g WHERE g.id = who_comes_looks.game_id
       AND (g.moved_at > who_comes_looks.at OR who_comes_looks.at < g.starts_at - who_comes_looks.look * 3600
         OR who_comes_looks.at > g.starts_at - who_comes_looks.look * 3600 + ?))`,
    LATE,
  );
}

/** One team's night: the replay the first time, the turnout of its looks, its counts and whether it is silent. */
function countTeam(sql: Sql, teamId: string, now: number) {
  const data = records(sql, teamId);
  const past = history(sql, data, now);
  if (
    !sql.exec("SELECT 1 FROM who_comes WHERE team_id = ?", teamId).toArray()
      .length
  )
    replay(sql, teamId, past);
  for (const { game, total } of past)
    sql.exec(
      "UPDATE who_comes_looks SET came = ? WHERE game_id = ? AND came IS NOT ?1",
      total,
      game.id,
    );
  const stored: Stored = { looks: {} };
  let silent = 0;
  LOOKS.forEach((look, bit) => {
    const rows = sql
      .exec<Counted & { starts_at: number }>(
        `SELECT w.will AS ours, w.ins, w.average, w.came, g.starts_at FROM who_comes_looks w
         JOIN games g ON g.id = w.game_id
         WHERE w.team_id = ? AND w.look = ? AND w.came IS NOT NULL AND g.starts_at >= ? ORDER BY g.starts_at, g.id`,
        teamId,
        look,
        now - WINDOW_DAYS * DAY,
      )
      .toArray();
    stored.looks[look] = {
      kinds: past.reduce(
        (sum, one) => addCounts(sum, one.looks[look].counts),
        {},
      ),
      exam: examOf(rows),
      recent: examOf(
        rows.filter((row) => row.starts_at >= now - RECENT_DAYS * DAY),
      ),
    };
    if (teamSilent(rows.slice(-TEAM_GAMES))) silent |= 1 << bit;
  });
  put(sql, teamId, now, stored, silent);
}

export const addLooks = (
  a: LookTotals | undefined,
  b: LookTotals,
): LookTotals =>
  a
    ? {
        kinds: addCounts(a.kinds, b.kinds),
        exam: addExams(a.exam, b.exam),
        recent: addExams(a.recent, b.recent),
      }
    : b;

/** This server's sums over its teams, leaving `except` out. */
export function serverTotals(sql: Sql, except = ALL): Pool {
  const out: Pool = { format: POOL_FORMAT, looks: {} };
  for (const row of sql
    .exec<{ counts: string }>(
      "SELECT counts FROM who_comes WHERE team_id NOT IN (?, ?) AND format = ?",
      ALL,
      except,
      POOL_FORMAT,
    )
    .toArray()) {
    const { looks } = JSON.parse(row.counts) as Stored;
    for (const look of LOOKS) {
      const found = looks[look];
      if (found) out.looks[look] = addLooks(out.looks[look], found);
    }
  }
  return out;
}

const allOf = (sql: Sql): All => {
  const row = rowOf(sql, ALL);
  return row ? (JSON.parse(row.counts) as All) : { verdict: {} };
};

const stale = (all: All, now: number) =>
  all.poolAt !== undefined && now - all.poolAt > POOL_DAYS * DAY;

/**
 * The verdict of each look over every team: this server's and, in `pool`, the sums of all other servers. Without a new
 * `pool` the last one stands.
 */
export function judge(sql: Sql, now: number, pool?: Pool) {
  const before = allOf(sql);
  const all: All = pool
    ? { pool, poolAt: now, verdict: {} }
    : { ...before, verdict: {} };
  const own = serverTotals(sql);
  const others = stale(all, now) ? undefined : all.pool;
  for (const look of LOOKS) {
    const mine = own.looks[look];
    const theirs = others?.looks[look];
    all.verdict[look] = holds(
      addExams(mine?.exam ?? noExam(), theirs?.exam ?? noExam()),
      addExams(mine?.recent ?? noExam(), theirs?.recent ?? noExam()),
    );
  }
  put(sql, ALL, now, all, 0);
}

/** How many skaters will come, as the records stand now; `ins` are those In and playing. */
function estimate(
  sql: Sql,
  data: Records,
  game: Game,
  now: number,
  look: Look,
) {
  const current = new Map(
    sql
      .exec<{
        person_id: string;
        status: Kind;
        guest: number;
        wait_seq: number | null;
        reconfirm: number;
      }>(
        "SELECT person_id, status, guest, wait_seq, reconfirm FROM availability WHERE game_id = ?",
        game.id,
      )
      .toArray()
      .map((row) => [row.person_id, row]),
  );
  const quiet = quietAt(data, now, game.id);
  const crowd: Seat[] = [];
  for (const personId of new Set([...data.members, ...current.keys()])) {
    if (data.goalie(game.id, personId)) continue;
    const answer = current.get(personId);
    const kind: Kind =
      !answer || answer.reconfirm
        ? "none"
        : answer.status === "in" && answer.guest
          ? "sub"
          : answer.status;
    const playing = kind === "in" || kind === "sub";
    if (!playing && !data.members.has(personId)) continue;
    if (kind === "none" && quiet(personId)) continue;
    // A waitlisted In does not come.
    if (playing && answer?.wait_seq !== null) continue;
    crowd.push({ personId, kind });
  }
  const ids = crowd.map((seat) => seat.personId);
  const out = suspendedAmong(sql, game.id, ids);
  if (game.kind === "playoff") {
    // Games are counted from the league's sheets, so only a linked player can be short of them,
    // and nobody is while the regular season has no sheet of the team's.
    const sheets = sql
      .exec(
        `SELECT 1 FROM games g
         JOIN game_player_stats s ON s.provider = g.provider AND s.league_ref = g.league_ref AND s.game_ref = g.game_ref
         JOIN team_league_links l ON l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref
           AND l.league_team_ref = s.league_team_ref
         WHERE g.team_id = ?1 AND g.provider = ?2 AND g.league_ref = ?3 AND g.kind = 'game' AND g.status = 'final'
           AND g.season_ref = COALESCE((SELECT regular_ref FROM league_seasons
             WHERE provider = ?2 AND league_ref = ?3 AND season_ref = ?4), ?4)
         LIMIT 1`,
        game.team_id,
        game.provider,
        game.league_ref,
        game.season_ref,
      )
      .toArray().length;
    // Games of that season with no sheet of the team's and no roll call: anyone may have played in them.
    const uncounted = sql
      .exec<{ games: number }>(
        `SELECT COUNT(*) AS games FROM games g
         WHERE g.team_id = ?1 AND g.provider = ?2 AND g.league_ref = ?3 AND g.kind = 'game'
           AND g.status IN ('scheduled','final') AND g.archived_at IS NULL AND g.roll_call_confirmed_at IS NULL
           AND g.season_ref = COALESCE((SELECT regular_ref FROM league_seasons
             WHERE provider = ?2 AND league_ref = ?3 AND season_ref = ?4), ?4)
           AND NOT EXISTS (SELECT 1 FROM game_player_stats s JOIN team_league_links l
             ON l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref
             AND l.league_team_ref = s.league_team_ref
             WHERE s.provider = g.provider AND s.league_ref = g.league_ref AND s.game_ref = g.game_ref)`,
        game.team_id,
        game.provider,
        game.league_ref,
        game.season_ref,
      )
      .one().games;
    const linked = new Set(
      sql
        .exec<{ person_id: string }>(
          `SELECT p.person_id FROM player_league_links p JOIN team_league_links l
             ON l.provider = p.provider AND l.league_ref = p.league_ref
           WHERE l.team_id = ? AND p.conflict IS NULL`,
          game.team_id,
        )
        .toArray()
        .map((row) => row.person_id),
    );
    for (const [personId, counter] of playoffCounters(
      sql,
      game.team_id,
      ids,
      game.local_date,
      seasonKey(game),
    ) ?? [])
      if (
        sheets &&
        counter !== "exempt" &&
        counter.games + uncounted < counter.minimum &&
        linked.has(personId)
      )
        out.add(personId);
  }
  const counted = crowd.filter((seat) => !out.has(seat.personId));
  const row = rowOf(sql, game.team_id);
  const own =
    (row && (JSON.parse(row.counts) as Stored).looks[look]?.kinds) ?? {};
  const all = allOf(sql);
  const others = addCounts(
    capped(serverTotals(sql, game.team_id).looks[look]?.kinds ?? {}),
    (!stale(all, now) && all.pool?.looks[look]?.kinds) || {},
  );
  return {
    will: willOf(
      counted.map((seat) => seat.kind),
      shares(own, others),
      maximums(sql, game.team_id).skaters,
    ),
    ins: counted.filter((seat) => seat.kind === "in" || seat.kind === "sub")
      .length,
  };
}

/** How many will come, when it may be said: null earlier than six days, and while the number has not proven itself. */
export function willCome(
  sql: Sql,
  gameId: string,
  now: number,
): { will: number; look: Look } | null {
  const game = sql
    .exec<Game>(
      "SELECT * FROM games WHERE id = ? AND kind IN ('game','playoff') AND status = 'scheduled' AND archived_at IS NULL",
      gameId,
    )
    .toArray()[0];
  const look = game && lookAt(game.starts_at - now);
  if (!game || !look) return null;
  const all = allOf(sql);
  const silent = rowOf(sql, game.team_id)?.silent ?? 0;
  if (
    !all.verdict[look] ||
    stale(all, now) ||
    silent & (1 << LOOKS.indexOf(look))
  )
    return null;
  const data = records(sql, game.team_id);
  const skaters = [...data.members].filter(
    (personId) => !data.goalie(game.id, personId),
  );
  if (skaters.length < FEWEST_PEOPLE) return null;
  return { will: estimate(sql, data, game, now, look).will, look };
}

/** The looks of games to come that are not written and can still be, `at` the instant each is due. */
const awaited = (sql: Sql, now: number) =>
  LOOKS.flatMap((look) =>
    sql
      .exec<{ id: string; at: number }>(
        `SELECT g.id, g.starts_at - ?1 AS at FROM games g
         WHERE g.status = 'scheduled' AND g.kind IN ('game','playoff') AND g.archived_at IS NULL
           AND g.starts_at > ?2 AND g.starts_at - ?1 >= ?2 - ?3
           AND NOT EXISTS (SELECT 1 FROM who_comes_looks w WHERE w.game_id = g.id AND w.look = ?4)
         ORDER BY g.starts_at, g.id`,
        look * 3600,
        now,
        LATE,
        look,
      )
      .toArray()
      .map((row) => ({ ...row, look })),
  );

function writeLooks(sql: Sql, now: number) {
  for (const due of awaited(sql, now)) {
    if (due.at > now) continue;
    const game = sql
      .exec<Game>("SELECT * FROM games WHERE id = ?", due.id)
      .one();
    const data = records(sql, game.team_id);
    const { will, ins } = estimate(sql, data, game, now, due.look);
    sql.exec(
      "INSERT OR IGNORE INTO who_comes_looks (game_id, team_id, look, at, will, ins, average) VALUES (?, ?, ?, ?, ?, ?, ?)",
      game.id,
      game.team_id,
      due.look,
      now,
      will,
      ins,
      averageOf(history(sql, data, now), now, ins),
    );
  }
}

const zoneOf = (core: Core) =>
  core.storage.kv.get<{ timeZone?: string }>("settings")?.timeZone ??
  DEFAULT_TIMEZONE;

type Night = { date: string; after: string | null };

const nightOf = (core: Core, date: string): Night => {
  const stored = core.storage.kv.get<Night>(NIGHT_KEY);
  return stored?.date === date ? stored : { date, after: "" };
};

const failed = (teamId: string | null, error: unknown) =>
  // The team and the kind of error, never its message.
  console.error(
    JSON.stringify({
      event: "who_comes_failed",
      team: teamId,
      error: error instanceof Error ? error.constructor.name : "unknown",
    }),
  );

/**
 * One tick: the looks that are due, then from 04:00 the night's walk over the teams, five at most, and after the last
 * the verdict. `pool` is the sums of all other servers, when they were just fetched. True when this tick ended the walk.
 */
export function tickWhoComes(core: Core, nowMs: number, pool?: Pool) {
  const sql = core.storage.sql;
  if (!present(sql)) return false;
  const now = Math.floor(nowMs / 1000);
  if ((core.storage.kv.get<number>(RETRY_KEY) ?? 0) > now) return false;
  try {
    core.storage.transactionSync(() => {
      dropLooks(sql);
      writeLooks(sql, now);
    });
  } catch (error) {
    core.storage.kv.put(RETRY_KEY, now + 3600);
    failed(null, error);
  }
  const local = Temporal.Instant.fromEpochMilliseconds(
    nowMs,
  ).toZonedDateTimeISO(zoneOf(core));
  const date = local.toPlainDate().toString();
  const night = nightOf(core, date);
  if (local.hour < NIGHT_HOUR || night.after === null) return false;
  const teams = sql
    .exec<{ id: string }>(
      "SELECT id FROM teams WHERE id > ? ORDER BY id LIMIT ?",
      night.after,
      BATCH + 1,
    )
    .toArray()
    .map((row) => row.id);
  for (const teamId of teams.slice(0, BATCH)) {
    try {
      core.storage.transactionSync(() => countTeam(sql, teamId, now));
    } catch (error) {
      // Counted again the next night; the others carry on.
      failed(teamId, error);
    }
    core.storage.kv.put<Night>(NIGHT_KEY, { date, after: teamId });
  }
  if (teams.length <= BATCH) {
    core.storage.transactionSync(() => judge(sql, now, pool));
    core.storage.kv.put<Night>(NIGHT_KEY, { date, after: null });
    return true;
  }
  return false;
}

/** Sends this server's sums to the directory and takes the others'. Nothing when it cannot be had. */
async function othersTotals(core: Core): Promise<Pool | undefined> {
  const guildId = core.storage.kv.get<string>("guild-id");
  if (!core.env || !guildId || !isSnowflake(guildId) || isReviewGuild(guildId))
    return;
  try {
    const others = await core.env.WORKSHOPS.getByName(
      "member-directory",
    ).platformWhoComes(guildId, serverTotals(core.storage.sql));
    // The call's type forgets that a tally is a pair.
    return others as Pool;
  } catch {
    // The last totals stand until they are too old; the next night asks again.
    return;
  }
}

/** The tick, and at the end of the night's walk the exchange with the directory and the verdict over its answer. */
export async function shareWhoComes(core: Core, nowMs: number) {
  if (!tickWhoComes(core, nowMs)) return;
  const pool = await othersTotals(core);
  if (pool)
    core.storage.transactionSync(() =>
      judge(core.storage.sql, Math.floor(nowMs / 1000), pool),
    );
}

/** When the alarm is next needed: the next look due, and the next 04:00 while there are games, played or coming. */
export function whoComesWake(core: Core, nowMs: number): number[] {
  const sql = core.storage.sql;
  if (!present(sql)) return [];
  const now = Math.floor(nowMs / 1000);
  // Nothing of this runs before a failed tick's wait is over.
  const retry = (core.storage.kv.get<number>(RETRY_KEY) ?? 0) * 1000;
  const after = (at: number) => Math.max(at, retry);
  const times: number[] = [];
  const due = awaited(sql, now).map((one) => one.at);
  if (due.length) times.push(after(Math.max(nowMs, Math.min(...due) * 1000)));
  if (
    !sql
      .exec(
        "SELECT 1 FROM games WHERE kind IN ('game','playoff') AND starts_at >= ? LIMIT 1",
        now - WINDOW_DAYS * DAY,
      )
      .toArray().length
  )
    return times;
  const local = Temporal.Instant.fromEpochMilliseconds(
    nowMs,
  ).toZonedDateTimeISO(zoneOf(core));
  const today = local.toPlainDate();
  const open = nightOf(core, today.toString()).after !== null;
  if (open && local.hour >= NIGHT_HOUR) return [...times, after(nowMs)];
  times.push(
    after(
      (open ? today : today.add({ days: 1 })).toZonedDateTime({
        timeZone: zoneOf(core),
        plainTime: Temporal.PlainTime.from({ hour: NIGHT_HOUR }),
      }).epochMilliseconds,
    ),
  );
  return times;
}

export function forgetWhoComes(sql: Sql, teamId: string) {
  if (!present(sql)) return;
  for (const table of ["who_comes", "who_comes_looks"])
    sql.exec(`DELETE FROM ${table} WHERE team_id = ?`, teamId);
}

// The kept game's looks win; the absorbed game's fill what it lacks.
onGameMerged(
  "who-comes",
  (sql, from, to) => {
    if (!present(sql)) return;
    sql.exec(
      "UPDATE OR IGNORE who_comes_looks SET game_id = ? WHERE game_id = ?",
      to,
      from,
    );
    sql.exec("DELETE FROM who_comes_looks WHERE game_id = ?", from);
  },
  { tables: ["who_comes_looks"] },
);

import { attendanceAgrees, finishedGame, seatOf } from "../smartmatch/evidence";
import { lineupSettings } from "../smartmatch/method";
import type { Signals } from "../smartmatch/projection";
import type { Role } from "../smartmatch/rating";
import { linkedFixture, resolvedOpponent } from "./identity";

export { type OpponentKey, opponentKey } from "./identity";

type Sql = Pick<SqlStorage, "exec">;
type Pressure = "one" | "two";
type Skill = "support" | "retrieval" | "finish";
type Advisory = {
  pressure: Pressure;
  games: number;
  attempts: number;
  unclear: number;
  reviewedOnly: true;
};
type Target = {
  id: string;
  team_id: string;
  starts_at: number;
  ends_at: number;
  home: number | null;
  kind: string;
  opponent: string;
};
const days = 90 * 86400;

function targetGame(sql: Sql, teamId: string, gameId: string) {
  if (!lineupSettings(sql, teamId).honePlusEnabled) return;
  const game = sql
    .exec<Target>(
      `SELECT g.id,g.team_id,g.starts_at,g.ends_at,g.home,g.kind,g.opponent
    FROM games g JOIN teams t ON t.id=g.team_id
    WHERE g.id=? AND g.team_id=? AND g.archived_at IS NULL AND t.archived_at IS NULL
      AND g.kind IN ('game','playoff') AND g.status='scheduled' AND g.ends_at>g.starts_at`,
      gameId,
      teamId,
    )
    .toArray()[0];
  if (!game) return;
  return {
    game,
    ref: resolvedOpponent(sql, game),
    bounds: [teamId, game.starts_at - days, game.starts_at] as const,
  };
}

// The reference time is the scheduled game. A delayed refresh cannot extend
// the history or admit a match that was still in progress at puck drop.
const eligible = `FROM hone_jobs j LEFT JOIN games g ON g.id=j.game_id
  WHERE j.team_id=?1 AND j.starts_at>=?2 AND j.starts_at<?3 AND j.active=1 AND j.state='complete'
  AND j.kind IN ('game','playoff') AND ${linkedFixture}
  AND (j.game_id IS NULL OR (${finishedGame})) AND coalesce(j.ends_at,g.ends_at,j.starts_at)<=?3`;

/** Internal input to the draft fingerprint. A dispute can change the linked
 * numbers independently of the job revision. Re-read both in the transaction. */
export function signalRevision(
  sql: Sql,
  teamId: string,
  gameId: string,
): string {
  const target = targetGame(sql, teamId, gameId);
  if (!target) return "";
  const jobs = sql
    .exec(
      `SELECT j.id,j.fixture,j.revision,j.starts_at,j.ends_at,j.game_id,g.home,g.ends_at game_end,
    j.home_ref,j.away_ref,j.our_side,
    (SELECT json_group_array(json_array(n.number,n.person_id,n.goalie,n.disputed) ORDER BY n.number)
      FROM hone_numbers n WHERE n.job=j.id) numbers
    ${eligible} ORDER BY j.id`,
      ...target.bounds,
    )
    .toArray();
  return JSON.stringify([
    target.game,
    target.ref,
    jobs,
    jobs.length ? reviewed(sql, target) : null,
  ]);
}

type Counts = { met: number; miss: number; unknown: number };
type History = Map<number, Counts>;
const empty = (): Counts => ({ met: 0, miss: 0, unknown: 0 });
function record(history: History, game: number, met: boolean | null) {
  const row = history.get(game) ?? empty();
  if (met === null) row.unknown++;
  else if (met) row.met++;
  else row.miss++;
  history.set(game, row);
}
function total(rows: Counts[]) {
  const sum = empty();
  for (const r of rows) {
    sum.met += r.met;
    sum.miss += r.miss;
    sum.unknown += r.unknown;
  }
  return sum;
}
function without(sum: Counts, r: Counts): Counts {
  return {
    met: sum.met - r.met,
    miss: sum.miss - r.miss,
    unknown: sum.unknown - r.unknown,
  };
}
const seen = (r: Counts) => r.met + r.miss;
const all = (r: Counts) => seen(r) + r.unknown;
const classified = (r: Counts) => seen(r) * 5 >= all(r) * 4;
const supports = (r: Counts) => seen(r) >= 3 && r.met > r.miss + r.unknown;

// First test the entire 90-day window. Then remove each game, including
// its unknowns, and require the smaller scouting floor to hold every time.
function stable(history: History) {
  const rows = [...history.values()];
  const sum = total(rows);
  const games = rows.filter((r) => seen(r) > 0).length;
  const positive = rows.filter(supports).length;
  if (
    games < 3 ||
    seen(sum) < 12 ||
    !classified(sum) ||
    sum.met * 100 < all(sum) * 65 ||
    positive < 2
  )
    return;
  for (const r of rows) {
    const left = without(sum, r);
    if (
      seen(left) < 8 ||
      !classified(left) ||
      left.met * 5 < all(left) * 3 ||
      positive - Number(supports(r)) < 2
    )
      return;
  }
  return { games, attempts: seen(sum), unclear: sum.unknown };
}

function trend(history: History) {
  // A failed exit still faced the reported pressure. Invert known counts
  // only: an unclear decision counts against either possible tendency.
  const reversed: History = new Map();
  for (const [game, { met, miss, unknown }] of history)
    reversed.set(game, { met: miss, miss: met, unknown });
  const two = stable(history);
  if (two) return { pressure: "two" as const, ...two };
  const one = stable(reversed);
  if (one) return { pressure: "one" as const, ...one };
}

type Exit = { game: number; at: number; two: number | null };
// The other side applies pressure. Count an exit once even when the two
// scouting depths cite different frames of it. A conflict stays unclear.
function reviewedExits(rows: Exit[]) {
  const history: History = new Map();
  let last: Exit | undefined;
  for (const row of rows) {
    if (last && last.game === row.game && row.at - last.at < 2) {
      if (row.two !== last.two) last.two = null;
      continue;
    }
    if (last)
      record(history, last.game, last.two === null ? null : last.two === 1);
    last = row;
  }
  if (last)
    record(history, last.game, last.two === null ? null : last.two === 1);
  return history;
}

/** Staff guidance on reviewed exits only. This result never enters Signals. */
export function matchupAdvisory(
  sql: Sql,
  teamId: string,
  gameId: string,
): Advisory | null {
  const target = targetGame(sql, teamId, gameId);
  return target ? reviewed(sql, target) : null;
}

type Window = NonNullable<ReturnType<typeof targetGame>>;
const validNumbers = `SELECT n.job,n.number,n.person_id FROM hone_numbers n
    JOIN recent j ON j.id=n.job JOIN people p ON p.id=n.person_id
    LEFT JOIN attendance a ON a.game_id=j.game_id AND a.person_id=n.person_id
    WHERE n.disputed=0 AND n.goalie=0 AND p.merged_into IS NULL AND ${attendanceAgrees}
    AND n.person_id NOT IN (SELECT person_id FROM lineup_excluded)`;

function reviewed(sql: Sql, target: Window): Advisory | null {
  if (!target.ref) return null;
  const rows = sql
    .exec<Exit>(
      `WITH recent AS (
      SELECT j.id,j.game_id,j.starts_at,coalesce(j.ends_at,g.ends_at) game_end,
        j.home_ref,j.away_ref,j.home_name,j.away_name,j.our_side ${eligible}
    ), valid AS (${validNumbers}), exits AS (
    SELECT j.starts_at game,c.source,r.at,
      CASE WHEN r.observed IN (0,1) AND r.confidence BETWEEN 0.85 AND 1 THEN r.metric='press2' END two
    FROM recent j JOIN hone_clips c ON c.job=j.id JOIN hone_reads r ON r.clip=c.id
    LEFT JOIN valid n ON n.job=j.id AND n.number=r.jersey
    WHERE r.metric IN ('press1','press2') AND c.angle='rink' AND c.score BETWEEN 75 AND 100
      AND r.at BETWEEN c.start AND c.end AND r.at>=0 AND (j.game_end IS NULL OR r.at<j.game_end-j.starts_at)
      AND (CASE r.side WHEN 'home' THEN j.away_ref ELSE j.home_ref END)=?4
      AND trim(CASE r.side WHEN 'home' THEN j.away_name ELSE j.home_name END)=trim(?5) COLLATE NOCASE
      AND (r.jersey IS NULL OR (j.our_side=r.side AND n.person_id IS NOT NULL))
      AND (r.unit IS NULL OR (r.side=j.our_side AND json_valid(r.unit) AND NOT EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(r.unit) THEN r.unit END) member
        LEFT JOIN valid u ON u.job=j.id AND u.number=member.value WHERE u.person_id IS NULL)))
    )
    SELECT game,min(at) at,CASE WHEN count(two)=count(*) AND min(two)=max(two) THEN min(two) END two
    FROM exits GROUP BY game,source ORDER BY game,min(at)`,
      ...target.bounds,
      target.ref,
      target.game.opponent,
    )
    .toArray();
  const result = trend(reviewedExits(rows));
  return result ? { ...result, reviewedOnly: true } : null;
}

// A source marked "full" still has a selected set of reviewed clips. Only a
// separately approved, enumerated census can supply a denominator. Today's
// processor always emits complete:false. No clip read is promoted here.
type Measurement = {
  event: string;
  side: "home" | "away";
  metric: Skill | "press1" | "press2";
  result: "met" | "miss" | "unknown";
  number?: number;
  confirmed?: boolean;
  role?: Role;
};
type Cohort = Map<string, History>;

function measured(sql: Sql, target: Window) {
  type Row = { game: number; side: string; events: string; roles: string };
  return sql
    .exec<Row>(
      `WITH recent AS (
    SELECT j.id,j.game_id,j.starts_at,j.our_side,
      CASE WHEN json_valid(j.coverage) THEN j.coverage END report
    ${eligible}
      AND j.level='own' AND g.home IS NOT NULL AND j.ends_at IS NOT NULL AND g.kind=?6
      AND (CASE j.our_side WHEN 'home' THEN j.away_ref ELSE j.home_ref END)=?4
      AND trim(g.opponent)=trim(?5) COLLATE NOCASE
  ), valid AS (${validNumbers}), roles AS (
    SELECT n.job,n.number,n.person_id,json_extract(seat.value,'$.slot') slot
    FROM valid n JOIN recent r ON r.id=n.job JOIN rosters l ON l.game_id=r.game_id AND l.state='published'
    JOIN json_each(CASE WHEN json_valid(l.published_slots) THEN l.published_slots END) seat
      ON CASE WHEN seat.type='object' THEN json_extract(seat.value,'$.personId') END=n.person_id
    GROUP BY n.job,n.number HAVING count(*)=1
  )
  SELECT j.starts_at game,j.our_side side,json_extract(report,'$.events') events,
    (SELECT json_group_object(number,json_array(person_id,slot)) FROM roles WHERE job=j.id) roles
  FROM recent j WHERE json_type(report,'$.complete')='true' AND json_type(report,'$.approved')='true'
    AND json_extract(report,'$.mode')='full' AND json_extract(report,'$.sample')='census'
    AND json_extract(report,'$.strength')='5v5' AND json_extract(report,'$.rubric')='v1'
    AND json_type(report,'$.events')='array' ORDER BY j.starts_at,j.id`,
      ...target.bounds,
      target.ref,
      target.game.opponent,
      target.game.kind,
    )
    .toArray();
}

// Compare the same role and criterion in the same games. Shrink toward 12
// peer opportunities. Even a very high raw rate needs a margin beyond the
// uncertainty of the comparison. Score unknowns against the proposed edge.
function advantage(own: Counts, peers: Counts, min: number) {
  if (seen(peers) < min || !classified(peers)) return false;
  const peer = (peers.met + peers.unknown) / all(peers);
  const estimate = (own.met + 12 * peer) / (all(own) + 12);
  const uncertainty = Math.sqrt(
    (estimate * (1 - estimate)) / seen(own) + (peer * (1 - peer)) / seen(peers),
  );
  return estimate - peer > 1.96 * uncertainty;
}

function stronger(history: History, group: Cohort) {
  if (!stable(history)) return false;
  const games = [...history.keys()];
  const peers = games.map((game) =>
    total(
      [...group.values()].flatMap((other) =>
        other === history ? [] : (other.get(game) ?? []),
      ),
    ),
  );
  if (peers.some((p) => !seen(p))) return false;
  const own = [...history.values()];
  const player = total(own),
    others = total(peers);
  return (
    advantage(player, others, 12) &&
    peers.every((other, i) => {
      const game = own[i];
      return (
        game && advantage(without(player, game), without(others, other), 8)
      );
    })
  );
}

export function matchupSignals(
  sql: Sql,
  teamId: string,
  gameId: string,
): Signals {
  const out: Signals = {
    pressure: null,
    games: 0,
    attempts: 0,
    support: [],
    retrieval: [],
    finish: [],
  };
  const target = targetGame(sql, teamId, gameId);
  if (
    !target?.ref ||
    target.game.home === null ||
    target.ref.startsWith('["name",')
  )
    return out;
  const pressure: History = new Map();
  const cohorts = new Map<
    string,
    { skill: Skill; role: Role; group: Cohort }
  >();
  const seenGames = new Set<number>();
  for (const row of measured(sql, target)) {
    // Multiple active censuses for the same fixture have no safe ordering.
    if (seenGames.has(row.game)) return out;
    seenGames.add(row.game);
    const roster = JSON.parse(row.roles) as Record<
      number,
      [string, string | null]
    >;
    const unique = new Set<string>();
    for (const e of JSON.parse(row.events) as Measurement[]) {
      if (
        !e ||
        typeof e.event !== "string" ||
        !e.event.trim() ||
        !["home", "away"].includes(e.side) ||
        !["met", "miss", "unknown"].includes(e.result)
      )
        return out;
      if (e.side !== row.side) continue;
      const exit = e.metric === "press1" || e.metric === "press2";
      const key = JSON.stringify([
        e.event,
        exit ? "pressure" : e.metric,
        exit ? null : e.number,
      ]);
      if (unique.has(key)) return out;
      unique.add(key);
      const actor =
        e.number !== undefined && Number.isInteger(e.number)
          ? roster[e.number]
          : undefined;
      if (exit) {
        if (e.number === undefined || actor)
          record(
            pressure,
            row.game,
            e.result === "unknown" ? null : e.metric === "press2",
          );
        continue;
      }
      const skill = e.metric;
      if (
        (skill !== "support" && skill !== "retrieval" && skill !== "finish") ||
        !actor ||
        !actor[1] ||
        e.confirmed !== true ||
        (e.role !== "F" && e.role !== "D") ||
        seatOf(actor[1]).type !== e.role
      )
        continue;
      const cohort = `${skill}:${e.role}`;
      const group = cohorts.get(cohort)?.group ?? new Map<string, History>();
      const history = group.get(actor[0]) ?? new Map<number, Counts>();
      record(
        history,
        row.game,
        e.result === "unknown" ? null : e.result === "met",
      );
      group.set(actor[0], history);
      cohorts.set(cohort, { skill, role: e.role, group });
    }
  }
  for (const { skill, role, group } of cohorts.values()) {
    for (const [id, history] of group) {
      if (!stronger(history, group)) continue;
      if (!out[skill].includes(id)) out[skill].push(id);
      out.roles ??= {};
      const qualified = out.roles[role] ?? {
        support: [],
        retrieval: [],
        finish: [],
      };
      qualified[skill].push(id);
      out.roles[role] = qualified;
    }
  }
  const pattern = trend(pressure);
  if (
    pattern &&
    out.support.some((id) => out.retrieval.some((other) => id !== other))
  ) {
    out.pressure = pattern.pressure;
    out.games = pattern.games;
    out.attempts = pattern.attempts;
  }
  return out;
}

import { finishedGame, seatOf } from "../smartmatch/evidence";
import { lineupSettings } from "../smartmatch/method";
import type { Signals } from "../smartmatch/projection";
import type { Role } from "../smartmatch/rating";
import { type Evidence, evidence, jobKey } from "./evidence";
import { assignedNumbers, linkedFixture, resolvedOpponent } from "./identity";
import type { Finding, Metric } from "./topics";

export { type OpponentKey, opponentKey } from "./identity";

type Sql = Pick<SqlStorage, "exec">;
type Pressure = "one" | "two";
type Skill = "support" | "retrieval" | "finish";
/** An existing staff film destination, never a new playback grant. */
export type PressureExample = {
  kind: "clip";
  pressure: Pressure;
  game: string;
  startsAt: number;
  watch: string;
  at: number;
} & (
  | { subject: "team"; key: "press1" | "press2" }
  | { subject: "scout"; opponent: string; key: Metric }
);
export type Advisory = {
  pressure: Pressure;
  matched: number;
  games: number;
  attempts: number;
  unclear: number;
  reviewedOnly: true;
  examples?: PressureExample[];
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
  nowSeconds?: number,
  report?: Evidence,
): string {
  const target = targetGame(sql, teamId, gameId);
  if (!target) return "";
  const jobs = sql
    .exec(
      `SELECT j.id,j.fixture,j.revision,j.starts_at,j.ends_at,j.game_id,g.home,g.ends_at game_end,
    j.home_ref,j.away_ref,j.our_side,
    (SELECT json_group_array(json_array(n.number,n.color,n.person_id,n.goalie,n.disputed) ORDER BY n.number,n.color)
      FROM hone_numbers n WHERE n.job=j.id) numbers
    ${eligible} ORDER BY j.id`,
      ...target.bounds,
    )
    .toArray();
  return JSON.stringify([
    target.game,
    target.ref,
    jobs,
    // Bind the actual selection. Passage of time alone is not a revision.
    jobs.length ? reviewed(sql, target, nowSeconds, report) : null,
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

type Exit = {
  job: string;
  game: number;
  at: number;
  pressure: Pressure | null;
  source: string;
  clip: string | null;
  scout: number;
};
type Attempt = Pick<Exit, "game" | "at" | "pressure"> & { reads: Exit[] };
const micros = (at: number) => Math.round(at * 1e6);

// The other side applies pressure. Count an exit once even when the two
// scouting depths cite different frames of it. A conflict stays unclear.
function reviewedExits(rows: Exit[]) {
  // Rows arrive in game-clock order. Resolve agreement across all calls,
  // including those whose footage has expired, before choosing examples.
  const sources = new Map<string, Attempt>();
  const attempts: Attempt[] = [];
  for (const row of rows) {
    const key = JSON.stringify([row.game, row.source]);
    let attempt = sources.get(key);
    if (!attempt) {
      const { game, at, pressure } = row;
      const last = attempts.at(-1);
      if (
        last &&
        last.game === game &&
        micros(at) - micros(last.at) < 2_000_000
      ) {
        attempt = last;
      } else {
        attempt = { game, at, pressure, reads: [] };
        attempts.push(attempt);
      }
      sources.set(key, attempt);
    }
    if (attempt.pressure !== row.pressure) attempt.pressure = null;
    if (row.clip) attempt.reads.push(row);
  }
  return attempts;
}

/** Staff guidance only. After the coaching seat check, pass the server time
 * and optionally the staff evidence from this same read. Never reuse a cached
 * report. Omit the clock for counts alone, including viewers without media. */
export function matchupAdvisory(
  sql: Sql,
  teamId: string,
  gameId: string,
  nowSeconds?: number,
  report?: Evidence,
): Advisory | null {
  const target = targetGame(sql, teamId, gameId);
  return target ? reviewed(sql, target, nowSeconds, report) : null;
}

type Window = NonNullable<ReturnType<typeof targetGame>>;
const validNumbers = `${assignedNumbers("recent")} AND n.goalie=0
    AND n.person_id NOT IN (SELECT person_id FROM lineup_excluded)`;

function* markers(findings: Finding[]) {
  for (const { key, games } of findings)
    for (const game of games) {
      if (game.session || game.print) continue;
      for (const clip of game.clips)
        if (clip.angle === "rink" && !clip.print) yield { key, game, clip };
    }
}

// A pressure read in a scouting job isn't itself a published finding.
// Require an existing marker for that opponent on the very same clip and
// decision frame. Never infer the number of forecheckers from a scout cue.
function pressureExamples(
  sql: Sql,
  target: Window,
  now: number,
  attempts: Attempt[],
  pressure: Pressure,
  current?: Evidence,
) {
  const candidates = new Map<string, { attempt: Attempt; read: Exit }>();
  for (const attempt of attempts) {
    if (!attempt.pressure) continue;
    for (const read of attempt.reads)
      if (jobKey(read.clip) && jobKey(read.job) && jobKey(read.source))
        candidates.set(read.clip, { attempt, read });
  }
  if (!candidates.size) return [];
  const report =
    current ??
    evidence(sql, target.game.team_id, now, undefined, true, target.ref);
  const scout = report.scouts.find((s) => s.id === target.ref);
  const team = report.team.filter(
    (f) => f.key === "press1" || f.key === "press2",
  );
  // The film room and the group projection have independent date limits.
  // A group clip has to be available in the film room as well.
  const shared =
    report.group &&
    new Set(Array.from(markers(report.group), ({ clip }) => clip.id));
  const selected = new Map<Attempt, PressureExample>();
  for (const { key, game, clip } of markers([
    ...team,
    ...(scout?.group ?? scout?.findings ?? []),
  ])) {
    const item = candidates.get(clip.id);
    if (!item || selected.has(item.attempt)) continue;
    const { attempt, read } = item;
    if (
      !attempt.pressure ||
      game.at !== read.game ||
      micros(clip.at) !== micros(read.at)
    )
      continue;
    const jump = {
      kind: "clip" as const,
      pressure: attempt.pressure,
      startsAt: game.at,
      game: game.id,
      watch: clip.id,
      at: read.at,
    };
    if (key === "press1" || key === "press2") {
      if (
        read.scout ||
        key !== (attempt.pressure === "two" ? "press2" : "press1") ||
        (shared && !shared.has(clip.id))
      )
        continue;
      selected.set(attempt, { ...jump, subject: "team", key });
    } else if (read.scout) {
      selected.set(attempt, {
        ...jump,
        subject: "scout",
        opponent: target.ref,
        key,
      });
    }
  }
  // Prefer separate games. Preserve the film room's quality order within a game.
  const clips = [...selected.values()].sort((a, b) => b.startsAt - a.startsAt);
  const support = clips.filter((c) => c.pressure === pressure);
  const first = support[0];
  const second =
    support.find((c) => c.startsAt !== first?.startsAt) ?? support[1];
  const other = clips.find((c) => c.pressure !== pressure);
  return [first, second, other].filter((c) => c !== undefined);
}

function reviewed(
  sql: Sql,
  target: Window,
  nowSeconds?: number,
  report?: Evidence,
): Advisory | null {
  if (!target.ref) return null;
  const now =
    nowSeconds && Number.isSafeInteger(nowSeconds) && nowSeconds > 0
      ? nowSeconds
      : null;
  const rows = sql
    .exec<Exit>(
      `WITH recent AS (
      SELECT j.id,j.game_id,j.kind,j.request,j.starts_at,coalesce(j.ends_at,g.ends_at) game_end,
        j.home_ref,j.away_ref,j.home_name,j.away_name,j.our_side ${eligible}
    ), valid AS (${validNumbers})
    SELECT j.id job,j.starts_at game,c.source,r.at,j.our_side IS NULL scout,
      CASE WHEN r.observed IN (0,1) AND r.confidence BETWEEN 0.85 AND 1
        THEN CASE r.metric WHEN 'press2' THEN 'two' ELSE 'one' END END pressure,
      CASE WHEN c.expires>?6 AND c.start>=0 AND c.end<=c.start+60 AND r.at<c.end
        AND c.at BETWEEN c.start AND c.end
        AND j.starts_at+c.end<=?6 AND (j.game_end IS NULL OR j.game_end<=?6 AND c.end<=j.game_end-j.starts_at)
        -- Keep private decisions out of an adjacent angle even after a dispute.
        AND NOT EXISTS (
          SELECT 1 FROM hone_clips p JOIN hone_reads x ON x.clip=p.id
          WHERE p.job=j.id AND x.side=j.our_side AND x.jersey IS NOT NULL
            AND (p.id=c.id OR (x.at>=c.start AND x.at<c.end))
        ) THEN c.id END clip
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
    ORDER BY j.starts_at DESC,r.at,c.id,r.metric`,
      ...target.bounds,
      target.ref,
      target.game.opponent,
      now,
    )
    .toArray();
  const attempts = reviewedExits(rows);
  const history: History = new Map();
  for (const { game, pressure } of attempts)
    record(history, game, pressure === null ? null : pressure === "two");
  const result = trend(history);
  if (!result) return null;
  const matched = attempts.filter((a) => a.pressure === result.pressure).length;
  const examples =
    now === null
      ? []
      : pressureExamples(sql, target, now, attempts, result.pressure, report);
  return {
    ...result,
    matched,
    reviewedOnly: true,
    ...(examples.length && { examples }),
  };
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
    SELECT j.id,j.game_id,j.kind,j.request,j.starts_at,j.our_side,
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

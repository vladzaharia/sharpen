// The goals of our score sheet as marks on the film's time, tied in order to the stops the film shows. No name and no
// number of anybody is read here.
import { sourceOf } from "../../league/sources";
import { RATE } from "./form";
import { type Moments, PERIOD, type Stop } from "./moments";

type Sql = Pick<SqlStorage, "exec">;

/** One goal of the sheet. `left` is seconds on the game clock. */
export type Anchor = {
  period: 1 | 2 | 3;
  left: number;
  /** Null: the sheet's team is not known. */
  side: "ours" | "theirs" | null;
  strength: string;
};
/** Times are moments of the film. */
export type TiedGoal = Anchor & {
  /** Where the clock alone puts it. */
  at: number;
  /** The last moment of play, and the faceoff after it. Null: no stop fits. */
  whistle: number | null;
  drop: number | null;
  /**
   * 0 to 100: how near the stop is to the sheet's time, and how much worse the game's next best order would be. It puts
   * goals in an order; no share of right ones was counted for it.
   */
  sure: number;
};

/** In the last seconds of a running period the clock stops with play. */
const STOPS = 30;
/** Seconds a stop may be from the sheet's time: on a running clock, and on one that stops. */
const NEAR = 25;
const NEAR_STOPPED = 75;
/** What a goal or a stop costs that stays alone. */
const ALONE = 1;

/**
 * The goals of the league's own sheet, without a shootout's. `clock` null: the sheet does not say whether its times are
 * time left. An uploaded one has no goal here; `all` says whether the game has none of those.
 */
export function sheetOf(sql: Sql, game: string) {
  const link = `SELECT l.league_team_ref FROM team_league_links l WHERE l.team_id=g.team_id AND l.provider=g.provider
    AND l.league_ref=g.league_ref AND l.conflict IS NULL`;
  const rows = sql
    .exec<{
      provider: string;
      source: string;
      period: string;
      clock: string;
      side: Anchor["side"];
      strength: string;
    }>(
      `SELECT c.provider,c.source,c.period,c.clock,c.strength,CASE
          WHEN c.league_team_ref IN (${link}) THEN 'ours'
          WHEN c.league_team_ref<>'' AND EXISTS(${link}) THEN 'theirs' END side
        FROM games g JOIN game_goals c ON c.provider=g.provider AND c.league_ref=g.league_ref AND c.game_ref=g.game_ref
        WHERE g.id=? ORDER BY c.seq`,
      game,
    )
    .toArray();
  const own = rows.filter((row) => row.source === "league");
  const goals = own.map(({ period, clock, side, strength }) => {
    const [, minutes, seconds] = /^(\d{1,2}):([0-5]\d)$/.exec(clock) ?? [];
    const number = ["1", "2", "3", "OT"].indexOf(period) + 1;
    return {
      period: number,
      left:
        minutes === undefined || !number
          ? null
          : Number(minutes) * 60 + Number(seconds),
      ...{ side, strength },
    };
  });
  const [first] = own;
  const clock = (first && sourceOf(first.provider)?.sheetClock) ?? null;
  return { goals, clock, all: own.length === rows.length };
}

/** The sheet's goals of the three periods by the clock. Overtime has no opener to count from. */
export const anchorsOf = (sql: Sql, game: string): Anchor[] => {
  const { goals, clock } = sheetOf(sql, game);
  return (clock ? goals : [])
    .flatMap(({ period, left, ...goal }) =>
      left === null || period > 3
        ? []
        : { ...goal, period: period as Anchor["period"], left },
    )
    .sort((a, b) => a.period - b.period || b.left - a.left);
};

/** One stop for each whistle: a line-up that breaks up and forms again drops the puck at its last. */
const once = <S extends { whistle: number }>(stops: S[]) =>
  stops.filter((s, i) => s.whistle !== stops[i + 1]?.whistle);

type Dead = { whistle: number; drop: number };
/** The stops of play in seconds, those left out where nobody played before. */
const deadOf = ({ stops }: Moments): Dead[] =>
  once(
    stops.flatMap(({ kind, whistle, drop }) =>
      whistle === null || ["start", "crowd", "break"].includes(kind)
        ? []
        : { whistle: whistle / RATE, drop: drop / RATE },
    ),
  );

/** How much of period 3's dead time the clock really stood: its last second must fall on the end of play. */
function stoodOf(moments: Moments) {
  const start = moments.starts[2] / RATE;
  const crowds = moments.stops.flatMap(({ kind, whistle }) =>
    kind === "crowd" && whistle !== null && whistle / RATE > start + PERIOD
      ? whistle / RATE
      : [],
  );
  const end = crowds.length ? Math.min(...crowds) : moments.end / RATE;
  const dead = deadOf(moments)
    .filter((s) => s.whistle > start && s.whistle < end)
    .reduce((sum, s) => sum + s.drop - s.whistle, 0);
  return dead ? Math.min(1, Math.max(0, (end - start - PERIOD) / dead)) : 1;
}

/** The second of the film at which the game clock showed this. Periods 1 and 2 run, 3 stops with play. */
export function filmSecond(
  moments: Moments,
  { period, left }: Pick<Anchor, "period" | "left">,
) {
  const played = PERIOD - left;
  const free = period === 3 ? 0 : Math.min(played, PERIOD - STOPS);
  const stood = period === 3 ? stoodOf(moments) : 1;
  let at = moments.starts[period - 1] as number;
  at = at / RATE + free;
  let runs = played - free;
  for (const { whistle, drop } of deadOf(moments)) {
    if (drop <= at) continue;
    const stop = Math.max(whistle, at);
    if (stop - at >= runs) break;
    runs -= stop - at;
    // What the clock still ran while nobody played.
    const ran = (drop - stop) * (1 - stood);
    if (ran >= runs) return stop + runs / (1 - stood);
    runs -= ran;
    at = drop;
  }
  return at + runs;
}

/** Goals and stops in order, each used once, either may stay alone. `costs[goal][stop]`: Infinity never fits. */
function order(costs: number[][], stops: number) {
  const best = [Array.from({ length: stops + 1 }, (_, j) => j * ALONE)];
  for (const [i, row] of costs.entries()) {
    const above = best[i] as number[];
    const line = [(i + 1) * ALONE];
    for (const [j, cost] of row.entries())
      line.push(
        Math.min(
          (above[j + 1] as number) + ALONE,
          (line[j] as number) + ALONE,
          (above[j] as number) + cost,
        ),
      );
    best.push(line);
  }
  const at = (i: number, j: number) => best[i]?.[j] as number;
  const pairs = new Map<number, number>();
  let [i, j] = [costs.length, stops];
  while (i && j) {
    if (at(i, j) === at(i - 1, j - 1) + (costs[i - 1]?.[j - 1] as number))
      pairs.set(--i, --j);
    else if (at(i, j) === at(i - 1, j) + ALONE) i--;
    else j--;
  }
  return { cost: at(costs.length, stops), pairs };
}

/** The stops a goal can be: play started again at center, and it was seen before. */
export const goalStops = ({ stops }: Moments) =>
  once(
    stops.filter(
      (s): s is Stop & { whistle: number } =>
        (s.kind === "center" || s.kind === "again") && s.whistle !== null,
    ),
  );

/** A goal with more left than a period has is a wrong entry, and is left out. */
export function tieGoals(moments: Moments, sheet: Anchor[]): TiedGoal[] {
  const goals = sheet.filter((g) => g.left <= PERIOD);
  const stops = goalStops(moments);
  const at = goals.map((g) => filmSecond(moments, g));
  const costs = goals.map((g, i) =>
    stops.map((s) => {
      const near = g.period === 3 || g.left < STOPS ? NEAR_STOPPED : NEAR;
      const off = Math.abs((at[i] as number) - s.whistle / RATE) / near;
      return s.period === g.period && off <= 1 ? off : Number.POSITIVE_INFINITY;
    }),
  );
  const { cost, pairs } = order(costs, stops.length);
  return goals.map((goal, i) => {
    const tied = { ...goal, at: Math.round((at[i] as number) * RATE) };
    const j = pairs.get(i);
    const stop = j === undefined ? undefined : stops[j];
    if (!stop) return { ...tied, whistle: null, drop: null, sure: 0 };
    const without = costs.map((row, n) =>
      n === i
        ? row.map((c, m) => (m === j ? Number.POSITIVE_INFINITY : c))
        : row,
    );
    const worse = Math.min(1, order(without, stops.length).cost - cost);
    const fits = 1 - (costs[i]?.[j as number] as number);
    return {
      ...tied,
      ...{ whistle: stop.whistle, drop: stop.drop },
      sure: Math.round(100 * fits * worse),
    };
  });
}

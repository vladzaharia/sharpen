// Lineup level maths: pure functions, no storage, no clock. Constants and formulas follow design.md sections A and B.

export type Role = "F" | "D";

// B: what counts as a previous working line.
export const WORKING_LINES: "played" | "scored" = "played";

// A, per-game value weights (Game Score ratios).
export const GOAL_WEIGHT = 1.0;
export const ASSIST_1_WEIGHT = 0.7;
export const ASSIST_2_WEIGHT = 0.5;
// A, totals-only assist weight.
export const TOTALS_ASSIST_WEIGHT = 0.6;
// A, penalty minutes weight and its cap.
export const PIM_WEIGHT = 0.075;
export const PIM_CAP = 4;
// A, situation factors: empty net 0.5, power play 0.8, else 1.0.
export const SITUATION_FACTOR = { EN: 0.5, PP: 0.8, EV: 1.0 } as const;

// A, linemate correction strength, and the clamp on the corrected value.
export const LINEMATE_BETA = 0.3;
export const Y_MIN = -0.3;
export const Y_MAX = 3.0;
// A, fixed-point iterations of the linemate correction per recompute.
export const LINEMATE_ITERATIONS = 3;

// A, evidence half-life in days.
export const RATING_HALF_LIFE_DAYS = 365;
// A, prior weight of the team baseline and the per-role baselines b_r.
export const BASELINE_WEIGHT = 30;
// Game score is about 0.27 per skater-game in the real league (design I.6), so F 0.30 and D 0.21 replace NHL-sized 0.5 and 0.35.
export const BASELINE_PRIOR: Record<Role, number> = { F: 0.3, D: 0.21 };
// Division records (P7b-1, p7b-spec.md). The F and D baselines are these shares of the division's average game value: 0.30 and
// 0.21 over the 0.27 measured in 10A (design I.6).
export const ROLE_SHARE: Record<Role, number> = {
  F: 0.3 / 0.27,
  D: 0.21 / 0.27,
};
// A division's spread is measured as measuredSpread (prior.ts) and compared with this reference, then kept between the
// limits below. 0.344 is that same measure on the simulation's calibration divisions (the six 8-team divisions the band
// widths were sized on, stored sheets of the first 13 rounds), the mean over its five seeds: the row "measured spread of
// game value" of `npm run sim:lineups` (cal.spread). Regenerate it the same way whenever the per-game value weights
// (GOAL_WEIGHT, TOTALS_ASSIST_WEIGHT, PIM_WEIGHT, PIM_CAP) or the simulation's generator change.
export const SPREAD_REFERENCE = 0.344;
// Defaults, not measurements: the limits keep one odd division from rescaling every band.
export const SPREAD_SCALE_MIN = 0.5;
export const SPREAD_SCALE_MAX = 1.5;
// Fewer games than this say nothing about a player's spread.
// A default.
export const SPREAD_MIN_GAMES = 3;
// Borrowing: a neighbour counts fully below W_min skater-games already pooled and not at all from W_full. Both are guesses
// (design I.5) that the simulation found insensitive (150 to 600 and 600 to 2400 rank alike), not measurements. Each step
// further halves it.
export const BORROW_W_MIN = 300;
export const BORROW_W_FULL = 1200;
// A default: two divisions out is as far as a record is trusted.
export const BORROW_MAX_STEPS = 2;
// A record carried from another team counts as one game worth up to CARRY_CAP, half its games, halved per division step.
// All three are defaults, not measurements.
export const CARRY_CAP = 6;
export const CARRY_SHARE = 0.5;
export const CARRY_STEP_DECAY = 0.5;
// A default, not a measurement: design I.6 wants this read from results, which are not stored yet. Cautious, between
// design I.5's 1.20 and the 1.9 sim-report.md 6b fitted. A record moves by this much per division of skill gap.
export const Q_STEP = 1.25;
// A default: a gap beyond two divisions is not extrapolated.
export const GAP_CAP = 2;

// A, shrinkage strength k_r. Real league spread puts k at 2 to 3 games on points, so F 4 and D 6 replace 12 and 18 (design I.6, sim-report.md).
export const SHRINKAGE_K: Record<Role, number> = { F: 4, D: 6 };
// A, uncertainty scale s_r.
export const SIGMA_SCALE: Record<Role, number> = { F: 0.7, D: 0.5 };

// A, band width per role, band range, and the uncertainty factor.
// One band is half the between-player sd of the real league, F 0.24 and D 0.135 (design I.6, sim-report.md).
export const BAND_WIDTH: Record<Role, number> = { F: 0.24, D: 0.135 };
export const BAND_MIN = -2;
export const BAND_MAX = 2;
export const UNCERTAINTY_FACTOR = 0.5;
// A, fewer effective games than this means no usable stats.
export const MIN_USABLE_N_EFF = 1;

// B, pair evidence half-life in days.
export const PAIR_HALF_LIFE_DAYS = 180;
// B, familiarity ceiling and saturation, production cap and its shrink.
export const PAIR_FAMILIARITY_MAX = 0.6;
export const PAIR_FAMILIARITY_GAMES = 4;
export const PAIR_PRODUCTION_CAP = 0.15;
export const PAIR_PRODUCTION_WEIGHT = 0.3;
export const PAIR_PRODUCTION_PRIOR = 10;
// B, storage: minimum together to keep a row, and the row cap per unit per team.
export const PAIR_MIN_TOGETHER = 0.5;
export const PAIR_MAX_ROWS = 300;

export type Band = -2 | -1 | 0 | 1 | 2;
export type Level = { band: Band; u: number };

export type GoalCredit = {
  situation: keyof typeof SITUATION_FACTOR;
  as: "G" | "A1" | "A2";
};

// One person in one game on our side. `credits` is null when only totals are known.
export type GameEvidence = {
  gameId: string;
  personId: string;
  role: Role;
  day: number; // game day, in days; only differences matter
  pim: number;
  credits: GoalCredit[] | null;
  goals: number; // used when credits is null
  assists: number; // used when credits is null
  mates: string[]; // unit-mates who attended, from the published lineup
};

export type RoleRating = { mu: number; nEff: number; sigma: number };

export type RatedPerson = RoleRating & {
  personId: string;
  role: Role;
  level: Level;
};

// What the division's records add to a team's rating. `baseline` replaces BASELINE_PRIOR, `spread` divides every stored
// distance from the baseline, and `carried` are records brought from another team, one game each.
export type Prior = {
  baseline: Record<Role, number> | null;
  spread: number;
  carried: readonly { personId: string; role: Role; w: number; y: number }[];
};
export const NO_PRIOR: Prior = { baseline: null, spread: 1, carried: [] };

export type TeamRatings = {
  mu0: Record<Role, number>;
  /** Every stored distance from `mu0` is divided by this (1 without division records). */
  spread: number;
  people: RatedPerson[]; // sorted by personId, then role
};

// A negative age (a game after the anchor day) weighs as today, never above 1.
function weightOf(ageDays: number, halfLife: number): number {
  return 0.5 ** (Math.max(0, ageDays) / halfLife);
}

export function ageWeight(ageDays: number): number {
  return weightOf(ageDays, RATING_HALF_LIFE_DAYS);
}

export function gameValue(row: GameEvidence): number {
  const minors = PIM_WEIGHT * Math.min(row.pim, PIM_CAP);
  if (row.credits === null) {
    return (
      GOAL_WEIGHT * row.goals + TOTALS_ASSIST_WEIGHT * row.assists - minors
    );
  }
  let sum = 0;
  for (const credit of row.credits) {
    const base =
      credit.as === "G"
        ? GOAL_WEIGHT
        : credit.as === "A1"
          ? ASSIST_1_WEIGHT
          : ASSIST_2_WEIGHT;
    sum += base * SITUATION_FACTOR[credit.situation];
  }
  return sum - minors;
}

export function correctedValue(
  y: number,
  mateMean: number,
  mu0: number,
): number {
  return Math.min(Y_MAX, Math.max(Y_MIN, y - LINEMATE_BETA * (mateMean - mu0)));
}

// Shrunk rating of one person in one role. `games` carry decay weights w and corrected values y'.
export function rateRole(
  role: Role,
  mu0: number,
  games: readonly { w: number; y: number }[],
): RoleRating {
  const k = SHRINKAGE_K[role];
  let nEff = 0;
  let sum = 0;
  for (const g of games) {
    nEff += g.w;
    sum += g.w * g.y;
  }
  return {
    mu: (k * mu0 + sum) / (k + nEff),
    nEff,
    sigma: SIGMA_SCALE[role] / Math.sqrt(k + nEff),
  };
}

export function levelOf(
  rating: RoleRating,
  mu0: number,
  role: Role = "F",
): Level {
  if (rating.nEff < MIN_USABLE_N_EFF)
    return { band: 0, u: Number.POSITIVE_INFINITY };
  const width = BAND_WIDTH[role];
  const raw = Math.round((rating.mu - mu0) / width);
  const band = Math.max(BAND_MIN, Math.min(BAND_MAX, raw)) + 0; // + 0 turns -0 into 0
  return {
    band: band as Band,
    u: (UNCERTAINTY_FACTOR * rating.sigma) / width,
  };
}

// A person with no evidence at all: either level, wide uncertainty.
export const NO_EVIDENCE: Level = { band: 0, u: Number.POSITIVE_INFINITY };

function compareRows(a: GameEvidence, b: GameEvidence): number {
  return (
    (a.gameId < b.gameId ? -1 : a.gameId > b.gameId ? 1 : 0) ||
    (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0) ||
    (a.role < b.role ? -1 : a.role > b.role ? 1 : 0)
  );
}

// Whole-team recompute. Age counts from `latestDay`, default the latest row's day.
export function rateTeam(
  input: readonly GameEvidence[],
  latestDay?: number,
  prior: Prior = NO_PRIOR,
): TeamRatings {
  const rows = [...input].sort(compareRows);
  const latest =
    latestDay ??
    rows.reduce((m, r) => Math.max(m, r.day), Number.NEGATIVE_INFINITY);
  const scored = rows.map((r) => ({
    r,
    w: ageWeight(latest - r.day),
    y: gameValue(r),
  }));

  const mu0 = { F: BASELINE_PRIOR.F, D: BASELINE_PRIOR.D };
  const centre = prior.baseline ?? BASELINE_PRIOR;
  for (const role of ["F", "D"] as const) {
    let sw = 0;
    let swy = 0;
    for (const { r, w, y } of scored) {
      if (r.role !== role) continue;
      sw += w;
      swy += w * y;
    }
    mu0[role] = (swy + BASELINE_WEIGHT * centre[role]) / (sw + BASELINE_WEIGHT);
  }

  // A carried record joins the role its person's own games weigh most in, else the role it names.
  const ownWeight = new Map<string, Record<Role, number>>();
  for (const { r, w } of scored) {
    const sums = ownWeight.get(r.personId) ?? { F: 0, D: 0 };
    sums[r.role] += w;
    ownWeight.set(r.personId, sums);
  }
  const carriedRole = (c: Prior["carried"][number]): Role => {
    const sums = ownWeight.get(c.personId);
    return sums ? (sums.D > sums.F ? "D" : "F") : c.role;
  };

  const keyOf = (personId: string, role: Role) => `${role}:${personId}`;
  let mus = new Map<string, number>();
  let ratings = new Map<string, RoleRating>();
  for (let pass = 0; pass <= LINEMATE_ITERATIONS; pass++) {
    // Pass 0 has no ratings yet, so every mate counts as the baseline.
    const grouped = new Map<
      string,
      {
        role: Role;
        id: string;
        games: { w: number; y: number }[];
        carried: { w: number; y: number }[];
      }
    >();
    for (const { r, w, y } of scored) {
      const base = mu0[r.role];
      let mateMean = base;
      if (r.mates.length > 0) {
        let total = 0;
        for (const mate of r.mates)
          total += mus.get(keyOf(mate, r.role)) ?? base;
        mateMean = total / r.mates.length;
      }
      const key = keyOf(r.personId, r.role);
      let entry = grouped.get(key);
      if (!entry) {
        entry = { role: r.role, id: r.personId, games: [], carried: [] };
        grouped.set(key, entry);
      }
      entry.games.push({
        w,
        y: correctedValue(y, mateMean, base),
      });
    }
    for (const c of prior.carried) {
      const role = carriedRole(c);
      const key = keyOf(c.personId, role);
      let entry = grouped.get(key);
      if (!entry) {
        entry = { role, id: c.personId, games: [], carried: [] };
        grouped.set(key, entry);
      }
      entry.carried.push({ w: c.w, y: c.y });
    }
    ratings = new Map();
    mus = new Map();
    for (const [key, e] of grouped) {
      const rating = rateRole(e.role, mu0[e.role], [...e.games, ...e.carried]);
      ratings.set(key, rating);
      // A carried record rates its person only: it never corrects a mate's games.
      mus.set(
        key,
        e.carried.length
          ? rateRole(e.role, mu0[e.role], e.games).mu
          : rating.mu,
      );
    }
  }

  const people: RatedPerson[] = [];
  for (const [key, rating] of ratings) {
    const role = key[0] as Role;
    people.push({
      ...rating,
      personId: key.slice(2),
      role,
      level: levelOf(
        prior.spread === 1
          ? rating
          : {
              ...rating,
              mu: mu0[role] + (rating.mu - mu0[role]) / prior.spread,
            },
        mu0[role],
        role,
      ),
    });
  }
  people.sort(
    (a, b) =>
      (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0) ||
      (a.role < b.role ? -1 : a.role > b.role ? 1 : 0),
  );
  return { mu0, spread: prior.spread, people };
}

export type PairMember = { personId: string; present: boolean };

// One game on our side: the published units and the goals, for pair scores.
export type PairGame = {
  gameId: string;
  day: number;
  units: { type: Role; members: PairMember[] }[];
  goals: { emptyNet: boolean; credited: string[] }[];
};

export type PairScore = {
  unit: Role;
  personId: string; // personId < partnerId
  partnerId: string;
  score: number;
  together: number;
};

export function pairScore(nIj: number, together: number, cIj: number): number {
  return (
    PAIR_FAMILIARITY_MAX * (1 - Math.exp(-nIj / PAIR_FAMILIARITY_GAMES)) +
    Math.min(
      PAIR_PRODUCTION_CAP,
      (PAIR_PRODUCTION_WEIGHT * cIj) / (together + PAIR_PRODUCTION_PRIOR),
    )
  );
}

export function pairKey(unit: Role, a: string, b: string): string {
  return a < b ? `${unit}:${a}|${b}` : `${unit}:${b}|${a}`;
}

export function pairScores(
  games: readonly PairGame[],
  mode: "played" | "scored" = WORKING_LINES,
  latestDay?: number,
): PairScore[] {
  const sorted = [...games].sort((a, b) =>
    a.gameId < b.gameId ? -1 : a.gameId > b.gameId ? 1 : 0,
  );
  const latest =
    latestDay ??
    sorted.reduce((m, g) => Math.max(m, g.day), Number.NEGATIVE_INFINITY);
  const acc = new Map<
    string,
    { unit: Role; a: string; b: string; together: number; n: number; c: number }
  >();
  for (const game of sorted) {
    const w = weightOf(latest - game.day, PAIR_HALF_LIFE_DAYS);
    for (const unit of game.units) {
      const here = [
        ...new Set(
          unit.members.filter((m) => m.present).map((m) => m.personId),
        ),
      ].sort();
      for (const [i, a] of here.entries()) {
        for (const b of here.slice(i + 1)) {
          const key = pairKey(unit.type, a, b);
          const entry = acc.get(key) ?? {
            unit: unit.type,
            a,
            b,
            together: 0,
            n: 0,
            c: 0,
          };
          acc.set(key, entry);
          entry.together += w;
          const credited = game.goals.filter(
            (g) => g.credited.includes(a) && g.credited.includes(b),
          );
          if (mode === "played" || credited.length > 0) entry.n += w;
          entry.c += w * credited.filter((g) => !g.emptyNet).length;
        }
      }
    }
  }
  const out: PairScore[] = [];
  for (const e of acc.values()) {
    if (e.together < PAIR_MIN_TOGETHER) continue;
    out.push({
      unit: e.unit,
      personId: e.a,
      partnerId: e.b,
      score: pairScore(e.n, e.together, e.c),
      together: e.together,
    });
  }
  const byUnit = (unit: Role) =>
    out
      .filter((p) => p.unit === unit)
      .sort(
        (x, y) =>
          y.score - x.score ||
          (x.personId < y.personId ? -1 : x.personId > y.personId ? 1 : 0) ||
          (x.partnerId < y.partnerId ? -1 : x.partnerId > y.partnerId ? 1 : 0),
      )
      .slice(0, PAIR_MAX_ROWS);
  return [...byUnit("D"), ...byUnit("F")];
}

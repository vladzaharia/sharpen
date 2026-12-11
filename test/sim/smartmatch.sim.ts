// Lineup simulation: measures the hidden rating (rating.ts) and the line builders (engine.ts) on generated
// teams. A report, not a gate: it asserts only that it ran and produced finite numbers.
// Deterministic: a seeded PRNG, no clock, no network. Run with `npm run sim:lineups`.
//
// Everything marked PROTOTYPE below is a division or opponent feature that has no code in src/ yet
// (design.md section I, opponent.md); it lives here only, and follows those formulas.
import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { fnv1a, type LineupPlayer, type Slot } from "../../src/team/lineup";
import {
  buildSmartDetailed,
  type Level,
  type SmartDetail,
  type SmartInput,
} from "../../src/team/smartmatch/engine";
import {
  borrowWeight,
  carriedGame,
  lineValue,
  type PooledLine,
  priorOf,
  type SkaterLine,
} from "../../src/team/smartmatch/prior";
import {
  ageWeight,
  BAND_MAX,
  BAND_MIN,
  BAND_WIDTH,
  BASELINE_PRIOR,
  BASELINE_WEIGHT,
  type GameEvidence,
  type GoalCredit,
  gameValue,
  NO_PRIOR,
  type PairGame,
  type Prior,
  pairKey,
  pairScores,
  type Role,
  rateRole,
  rateTeam as rateTeamEngine,
  SHRINKAGE_K,
  type TeamRatings,
  UNCERTAINTY_FACTOR,
} from "../../src/team/smartmatch/rating";
import {
  type Candidate,
  defaultRates,
  type Lean,
  type LeanParams,
  type Pool as LeanPool,
  type Rates as LeanRates,
  leanOf,
  probF as leanProbF,
  planSwaps,
  SPEC_LEAN,
} from "./lean";

// ---------------------------------------------------------------------------------------------
// Pinned parameters (design.md section G, "Simulation (P6)")
// ---------------------------------------------------------------------------------------------
const BASE_SEED = 20261210;
const SEED_COUNT = 5;
const TEAMS = 50;
const DIVISION_SIZE = 8; // 6 divisions of 8 and one of 2
const GAMES = Number(process.env.SIM_GAMES ?? 24);
const POOL_MIN = 16;
const POOL_MAX = 22;
const UNLINKED = 0.3;
const SHEET_SHARE = 0.85;
// The scoring generator, fitted to the 10A row of design.md I.6 (see the calibration table of the report).
// SIM_GEN="name=value,..." overrides them, for hand tuning with SIM_CALIB=1.
const GEN = {
  attendance: 0.78,
  teamGoals: 3.35,
  lineWeight: 0.5,
  scorerWeight: 1.4,
  assistWeight: 1.0,
  a1Share: 0.73,
  a2Share: 0.07,
  drop: 0.1,
  // The league gives no position, so the defence model is an assumption: adult rec hockey puts about 15 to 20% of
  // goals and 30 to 35% of assists on defencemen. dGoal and dAssist are tuned to that (cal.dGoals, cal.dAssists),
  // and the report sweeps it (section 2d). The pair on the ice is chosen like a line, by its summed skill.
  dGoal: 0.13,
  dAssist: 0.3,
  pairWeight: 0.5,
};
for (const pair of (process.env.SIM_GEN ?? "").split(",")) {
  const [key, value] = pair.split("=");
  if (key && key in GEN) (GEN as Record<string, number>)[key] = Number(value);
}
/** Share of skaters with no stated position (empty ranks), for the lean measurement; 0 leaves every world as it was. */
let UNSTATED = 0;
const MINORS = 0.3;
const STACKED_SHARE = 0.6; // opponent.md: 60% of opponents stack their lines
const DAY = 7; // one game a week
const MATCH_FROM = 12; // first round the matchup and line measures use

const g = <T>(list: ArrayLike<T>, i: number): T => list[i] as T;
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : 0);
const sd = (xs: readonly number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
};
const clamp = (x: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, x));

// design.md I.6: the engine ships shrinkage k_F 4 and k_D 6 (the sweep below runs 2 to 10), baselines F 0.30 and
// D 0.21, and one level is 0.5 of the between-player sd of points per game (BAND_WIDTH F 0.24, D 0.135; 10A: 0.41
// over all skaters). The sim starts from those defaults. src/ is out of bounds here, so for the sweep it sets the
// engine's exported k only for the duration of one rateTeam call and recomputes the bands from the engine's mu and
// sigma.
/** Shrinkage in force for the sim's own calls: the starting values, and the sweep's current value. */
const K_START: Record<Role, number> = { ...SHRINKAGE_K };
const kNow: Record<Role, number> = { ...K_START };
/**
 * One level is 0.5 of the between-player sd of points per game, per role: half of the sds the generator produces for
 * forwards and defence (0.48 and 0.27; table 0 checks them). The league gives no position, so the split is an
 * assumption of the generator; the 10A skater-wide sd is 0.41.
 */
const LEVEL_WIDTH: Record<Role, number> = BAND_WIDTH;
/** An opponent's skaters have no position, so their deviations use the skater-wide width. */
const SKATER_WIDTH = (2 * LEVEL_WIDTH.F + LEVEL_WIDTH.D) / 3;
function reband(r: TeamRatings): TeamRatings {
  return {
    ...r,
    people: r.people.map((p) => {
      const width = LEVEL_WIDTH[p.role];
      const raw = Math.round((p.mu - r.mu0[p.role]) / width);
      const band = clamp(raw, BAND_MIN, BAND_MAX) + 0;
      return {
        ...p,
        level:
          p.nEff < 1
            ? { band: 0, u: Number.POSITIVE_INFINITY }
            : {
                band: band as Level["band"],
                u: (UNCERTAINTY_FACTOR * p.sigma) / width,
              },
      };
    }),
  };
}
const rateTeam = (
  evidence: Parameters<typeof rateTeamEngine>[0],
  day: number,
  prior: Prior = NO_PRIOR,
) => {
  const shipped = { ...SHRINKAGE_K };
  SHRINKAGE_K.F = kNow.F;
  SHRINKAGE_K.D = kNow.D;
  try {
    return reband(rateTeamEngine(evidence, day, prior));
  } finally {
    SHRINKAGE_K.F = shipped.F;
    SHRINKAGE_K.D = shipped.D;
  }
};

/** The engine's role rating at the sim's current shrinkage. */
const rateRoleNow = (
  role: Role,
  mu0: number,
  games: readonly { w: number; y: number }[],
) => {
  const shipped = { ...SHRINKAGE_K };
  SHRINKAGE_K.F = kNow.F;
  SHRINKAGE_K.D = kNow.D;
  try {
    return rateRole(role, mu0, games);
  } finally {
    SHRINKAGE_K.F = shipped.F;
    SHRINKAGE_K.D = shipped.D;
  }
};

// ---------------------------------------------------------------------------------------------
// Seeded randomness
// ---------------------------------------------------------------------------------------------
type Rng = () => number;
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A stream keyed by the seed and a path, so a draw does not depend on what was drawn elsewhere. */
const rngFor = (seed: number, ...keys: (string | number)[]): Rng =>
  mulberry32(fnv1a(`${seed}|${keys.join("|")}`));
function normal(rng: Rng): number {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}
function poisson(rng: Rng, lambda: number): number {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > limit);
  return k - 1;
}
function pickWeighted(rng: Rng, weights: readonly number[]): number {
  const total = sum(weights);
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= g(weights, i);
    if (r <= 0) return i;
  }
  return weights.length - 1;
}
function shuffled<T>(rng: Rng, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [g(out, j), g(out, i)];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------------------------
function ranksOf(xs: readonly number[]): number[] {
  const order = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && g(order, j + 1)[0] === g(order, i)[0]) j++;
    const rank = (i + j) / 2;
    for (let k = i; k <= j; k++) out[g(order, k)[1]] = rank;
    i = j + 1;
  }
  return out;
}
function pearson(a: readonly number[], b: readonly number[]): number {
  const ma = mean(a);
  const mb = mean(b);
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < a.length; i++) {
    sab += (g(a, i) - ma) * (g(b, i) - mb);
    saa += (g(a, i) - ma) ** 2;
    sbb += (g(b, i) - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}
/** Spearman with average ranks for ties; a constant series (no information) scores 0. */
const spearman = (a: readonly number[], b: readonly number[]) =>
  pearson(ranksOf(a), ranksOf(b));

function lgamma(x: number): number {
  const c = [
    76.1800917294715, -86.5053203294168, 24.0140982408309, -1.23173957245016,
    0.120865097386618e-2, -0.5395239384953e-5,
  ];
  let y = x;
  let t = x + 5.5;
  t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015;
  for (const cj of c) s += cj / ++y;
  return -t + Math.log((2.506628274631 * s) / x);
}

// ---------------------------------------------------------------------------------------------
// World: teams, skaters, games
// ---------------------------------------------------------------------------------------------
type Pos = "F" | "D";
type Regime = "smartmatch" | "traditional" | "mixed";
type Skater = {
  id: string;
  team: number;
  pos: Pos;
  skill: number;
  linked: boolean;
  ranks: LineupPlayer["ranks"];
};
type App = {
  id: string;
  role: Role;
  unit: string;
  pim: number;
  credits: GoalCredit[];
};
/** One skater on one stored sheet. */
type Row = {
  round: number;
  gi: number;
  division: number;
  team: number;
  id: string;
  role: Role;
  y: number;
  g: number;
  a1: number;
  a2: number;
  pim: number;
};
type Side = {
  team: number;
  round: number;
  input: SmartInput;
  detail: SmartDetail;
  apps: App[];
  goals: string[][];
};
type Game = {
  gi: number;
  round: number;
  division: number;
  teams: [number, number];
  sheet: boolean;
  sides: [Side, Side];
  rows: Row[];
};
type TeamState = {
  id: number;
  division: number;
  style: "smartmatch" | "traditional";
  skaters: Skater[];
  evidence: GameEvidence[];
  pairGames: PairGame[];
  previous: Map<string, string>;
  ratingsAfter: TeamRatings[]; // index n: after n games
  sideAt: Side[]; // by round
  oppAt: number[];
  gameAt: number[];
};
type World = {
  seed: number;
  regime: Regime;
  teams: TeamState[];
  skaters: Map<string, Skater>;
  games: Game[];
};

const roleOfSlot = (slot: string): Role | null =>
  /^L\d+/.test(slot) ? "F" : /^P\d+/.test(slot) ? "D" : null;
const unitOfSlot = (slot: string): string => /^[LP]\d+/.exec(slot)?.[0] ?? slot;
const divisionOf = (team: number) => Math.floor(team / DIVISION_SIZE);

function makeSkaters(seed: number, team: number, skillSd: number): Skater[] {
  const rng = rngFor(seed, "pool", team);
  const pool = POOL_MIN + Math.floor(rng() * (POOL_MAX - POOL_MIN + 1));
  const nD = Math.round(pool / 3);
  const out: Skater[] = [];
  for (let i = 0; i < pool; i++) {
    const pos: Pos = i < pool - nD ? "F" : "D";
    const id = `t${String(team).padStart(2, "0")}p${String(i).padStart(2, "0")}`;
    const ranks: LineupPlayer["ranks"] =
      pos === "F"
        ? {
            C: rng() < 0.3 ? 1 : rng() < 0.6 ? 2 : 3,
            W: rng() < 0.5 ? 1 : 2,
            D: rng() < 0.5 ? 3 : null,
          }
        : { D: rng() < 0.7 ? 1 : 2, C: null, W: rng() < 0.5 ? 3 : null };
    const unstated = UNSTATED > 0 && rngFor(seed, "unstated", id)() < UNSTATED;
    out.push({
      id,
      team,
      pos,
      skill: skillSd * normal(rng),
      linked: rng() >= UNLINKED,
      ranks: unstated ? {} : ranks,
    });
  }
  return out;
}

/** Circle-method round robin: the pairs of one division in one round. */
function pairingsOf(teams: number[], round: number): [number, number][] {
  const n = teams.length;
  if (n === 2) return [[g(teams, 0), g(teams, 1)]];
  const rest = teams.slice(1);
  const shift = round % (n - 1);
  const rot = [...rest.slice(shift), ...rest.slice(0, shift)];
  const ring = [g(teams, 0), ...rot];
  const out: [number, number][] = [];
  for (let i = 0; i < n / 2; i++) out.push([g(ring, i), g(ring, n - 1 - i)]);
  return out;
}

function levelsOf(r: TeamRatings): SmartInput["levels"] {
  const out: SmartInput["levels"] = {};
  for (const p of r.people) {
    const entry = out[p.personId] ?? {};
    entry[p.role] = p.level;
    out[p.personId] = entry;
  }
  return out;
}

function pairsOf(games: readonly PairGame[]): SmartInput["pairs"] {
  const out: SmartInput["pairs"] = {};
  for (const p of pairScores(games))
    out[pairKey(p.unit, p.personId, p.partnerId)] = p.score;
  return out;
}

type Credits = Map<string, GoalCredit[]>;
function playSide(
  rng: Rng,
  slots: readonly Slot[],
  skater: Map<string, Skater>,
  rate: number = GEN.teamGoals,
): { apps: App[]; goals: string[][] } {
  const goalList: string[][] = [];
  const lines = new Map<string, string[]>();
  const pairs = new Map<string, string[]>();
  const apps: App[] = [];
  const credits: Credits = new Map();
  for (const s of slots) {
    if (s.personId === null || s.position === "G") continue;
    const unit = unitOfSlot(s.slot);
    const target = s.position === "D" ? pairs : lines;
    const list = target.get(unit) ?? [];
    list.push(s.personId);
    target.set(unit, list);
    credits.set(s.personId, []);
  }
  const skillOf = (id: string) => (skater.get(id) as Skater).skill;
  const isD = (id: string) => (skater.get(id) as Skater).pos === "D";
  const lineList = [...lines.values()];
  const pairList = [...pairs.values()];
  const goals = poisson(rng, rate);
  for (let n = 0; n < goals; n++) {
    const onIce: string[] = [];
    if (lineList.length > 0) {
      const w = lineList.map((l) =>
        Math.exp(GEN.lineWeight * sum(l.map((id) => skillOf(id)))),
      );
      onIce.push(...g(lineList, pickWeighted(rng, w)));
    }
    if (pairList.length > 0) {
      const wp = pairList.map((l) =>
        Math.exp(GEN.pairWeight * sum(l.map((id) => skillOf(id)))),
      );
      onIce.push(...g(pairList, pickWeighted(rng, wp)));
    }
    if (onIce.length === 0) continue;
    const scorer = g(
      onIce,
      pickWeighted(
        rng,
        onIce.map(
          (id) =>
            Math.exp(GEN.scorerWeight * skillOf(id)) *
            (isD(id) ? GEN.dGoal : 1),
        ),
      ),
    );
    const got: [string, GoalCredit["as"]][] = [[scorer, "G"]];
    let others = onIce.filter((id) => id !== scorer);
    const assistW = (id: string) =>
      Math.exp(GEN.assistWeight * skillOf(id)) * (isD(id) ? GEN.dAssist : 1);
    if (rng() < GEN.a1Share && others.length > 0) {
      const a1 = g(others, pickWeighted(rng, others.map(assistW)));
      got.push([a1, "A1"]);
      others = others.filter((id) => id !== a1);
      if (rng() < GEN.a2Share && others.length > 0)
        got.push([g(others, pickWeighted(rng, others.map(assistW))), "A2"]);
    }
    const credited: string[] = [];
    for (const [id, as] of got)
      if (rng() >= GEN.drop) {
        (credits.get(id) as GoalCredit[]).push({ situation: "EV", as });
        credited.push(id);
      }
    goalList.push(credited);
  }
  for (const s of slots) {
    if (s.personId === null || s.position === "G") continue;
    apps.push({
      id: s.personId,
      role: s.position === "D" ? "D" : "F",
      unit: unitOfSlot(s.slot),
      pim: 2 * poisson(rng, MINORS),
      credits: credits.get(s.personId) as GoalCredit[],
    });
  }
  return { apps, goals: goalList };
}

function generateWorld(seed: number, regime: Regime, skillSd = 1): World {
  const teams: TeamState[] = [];
  const skaters = new Map<string, Skater>();
  for (let t = 0; t < TEAMS; t++) {
    const style =
      regime === "mixed"
        ? rngFor(seed, "style", t)() < STACKED_SHARE
          ? "traditional"
          : "smartmatch"
        : regime;
    const list = makeSkaters(seed, t, skillSd);
    for (const s of list) skaters.set(s.id, s);
    teams.push({
      id: t,
      division: divisionOf(t),
      style,
      skaters: list,
      evidence: [],
      pairGames: [],
      previous: new Map(),
      ratingsAfter: [rateTeam([], 0)],
      sideAt: [],
      oppAt: [],
      gameAt: [],
    });
  }
  const divisions: number[][] = [];
  for (let t = 0; t < TEAMS; t++) {
    const d = divisionOf(t);
    divisions[d] = [...(divisions[d] ?? []), t];
  }
  const games: Game[] = [];
  for (let round = 0; round < GAMES; round++) {
    const day = round * DAY;
    const gid = `r${String(round).padStart(2, "0")}`;
    for (const members of divisions) {
      for (const [a, b] of pairingsOf(members, round)) {
        const gi = games.length;
        const sheet =
          rngFor(seed, "sheet", round, Math.min(a, b))() < SHEET_SHARE;
        const sides = [a, b].map((t): Side => {
          const team = g(teams, t);
          const rng = rngFor(seed, "attend", t, round);
          const players: LineupPlayer[] = [];
          for (const s of team.skaters) {
            const present = rng() < GEN.attendance;
            const answeredAt = Math.floor(rng() * 1_000_000);
            if (!present) continue;
            const previous = team.previous.get(s.id);
            players.push({
              personId: s.id,
              ranks: s.ranks,
              answeredAt,
              debt: 0,
              ...(previous === undefined ? {} : { previous }),
            });
          }
          const rating = g(team.ratingsAfter, round);
          const input: SmartInput = {
            gameId: `${gid}t${t}`,
            players,
            template: { lines: 4, pairs: 3, goalies: 1 },
            locked: [],
            method: team.style,
            levels: levelsOf(rating),
            pairs: pairsOf(team.pairGames),
          };
          const detail = buildSmartDetailed(input);
          const { apps, goals } = playSide(
            rngFor(seed, "goals", t, round),
            detail.result.slots,
            skaters,
          );
          return { team: t, round, input, detail, apps, goals };
        }) as [Side, Side];
        const rows: Row[] = [];
        for (const side of sides) {
          const team = g(teams, side.team);
          team.sideAt[round] = side;
          const other = side === sides[0] ? b : a;
          team.oppAt[round] = other;
          team.gameAt[round] = gi;
          // Published units and goals, for pair scores (every game), evidence and rows (stored sheets only).
          const unitsMap = new Map<
            string,
            { type: Role; members: { personId: string; present: boolean }[] }
          >();
          for (const app of side.apps) {
            const u = unitsMap.get(app.unit) ?? { type: app.role, members: [] };
            u.members.push({ personId: app.id, present: true });
            unitsMap.set(app.unit, u);
          }
          const goalCredits = sheet
            ? side.goals.map((credited) => ({
                emptyNet: false,
                credited: credited.filter(
                  (id) => (skaters.get(id) as Skater).linked,
                ),
              }))
            : [];
          team.pairGames.push({
            gameId: `${gid}t${side.team}`,
            day,
            units: [...unitsMap.values()],
            goals: goalCredits,
          });
          team.previous = new Map(
            side.detail.result.slots
              .filter((s) => s.personId !== null && s.position !== "G")
              .map((s) => [s.personId as string, s.slot]),
          );
          if (!sheet) continue;
          for (const app of side.apps) {
            const skater = skaters.get(app.id) as Skater;
            const y = gameValue({
              gameId: "",
              personId: app.id,
              role: app.role,
              day,
              pim: app.pim,
              credits: app.credits,
              goals: 0,
              assists: 0,
              mates: [],
            });
            rows.push({
              round,
              gi,
              division: team.division,
              team: side.team,
              id: app.id,
              role: app.role,
              y,
              g: app.credits.filter((c) => c.as === "G").length,
              a1: app.credits.filter((c) => c.as === "A1").length,
              a2: app.credits.filter((c) => c.as === "A2").length,
              pim: app.pim,
            });
            if (!skater.linked) continue;
            team.evidence.push({
              gameId: `${gid}t${side.team}`,
              personId: app.id,
              role: app.role,
              day,
              pim: app.pim,
              credits: app.credits,
              goals: 0,
              assists: 0,
              mates: side.apps
                .filter((o) => o.unit === app.unit && o.id !== app.id)
                .map((o) => o.id),
            });
          }
        }
        games.push({
          gi,
          round,
          division: divisionOf(a),
          teams: [a, b],
          sheet,
          sides,
          rows,
        });
      }
    }
    for (const team of teams)
      team.ratingsAfter.push(rateTeam(team.evidence, day));
  }
  return { seed, regime, teams, skaters, games };
}

// ---------------------------------------------------------------------------------------------
// Arrangements, measured on true skill
// ---------------------------------------------------------------------------------------------
type Member = { id: string; unit: number; cls: number }; // cls 0 C, 1 W, 2 D

const classOfSlot = (slot: string): number =>
  /^L\d+C$/.test(slot)
    ? 0
    : /^L\d+W\d+$/.test(slot)
      ? 1
      : /^P\d+[LR]$/.test(slot)
        ? 2
        : -1;
const unitNoOf = (slot: string): number =>
  Number(/^[LP](\d+)/.exec(slot)?.[1] ?? 0);

function membersOf(slots: readonly Slot[], kind: Role): Member[] {
  const out: Member[] = [];
  for (const s of slots) {
    if (s.personId === null || roleOfSlot(s.slot) !== kind) continue;
    out.push({
      id: s.personId,
      unit: unitNoOf(s.slot),
      cls: classOfSlot(s.slot),
    });
  }
  return out;
}

function unitTargets(sizes: readonly number[], kind: Role): number[] {
  return sizes.map((n) =>
    kind === "F" ? (n === 3 ? 2 : n === 2 ? 1 : 0) : n === 2 ? 1 : 0,
  );
}

type Meas = { b: number; hits: number; lines: number };
/** Spread of true unit means (the B of the design, in skill units) and the two-strong hit count. */
function measure(
  members: readonly Member[],
  skill: (id: string) => number,
  kind: Role,
): Meas {
  const byUnit = new Map<number, number[]>();
  for (const m of members) {
    const list = byUnit.get(m.unit) ?? [];
    list.push(skill(m.id));
    byUnit.set(m.unit, list);
  }
  const units = [...byUnit.entries()]
    .sort((a, b) => a[0] - b[0])
    .map((e) => e[1]);
  const all = units.flat();
  const gm = mean(all);
  let b = 0;
  for (const u of units) b += u.length * (mean(u) - gm) ** 2;
  const t = unitTargets(
    units.map((u) => u.length),
    kind,
  );
  const S = sum(t);
  let hits = 0;
  let lines = 0;
  if (S > 0 && S <= all.length) {
    const thr = g(
      [...all].sort((x, y) => y - x),
      S - 1,
    );
    units.forEach((u, k) => {
      if (g(t, k) === 0) return;
      lines++;
      if (u.filter((x) => x >= thr).length === g(t, k)) hits++;
    });
  }
  return { b, hits, lines };
}

/** The same dressed people, shuffled inside their position over the same slots. */
function randomised(rng: Rng, members: readonly Member[]): Member[] {
  const out: Member[] = [];
  for (const cls of [0, 1, 2]) {
    const mine = members.filter((m) => m.cls === cls);
    const ids = shuffled(
      rng,
      mine.map((m) => m.id),
    );
    mine.forEach((m, i) => {
      out.push({ ...m, id: g(ids, i) });
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// PROTOTYPE: forward-group enumerator with the objective of design C4 and the opponent term of
// opponent.md section 2. It exists to sweep epsilon and to test the bent target, neither of which the
// engine exposes. A parity check against the engine's own choice is reported with the numbers.
// ---------------------------------------------------------------------------------------------
type Spec = {
  K: number;
  unitNos: number[];
  size: number[];
  capC: number[];
  capW: number[];
  ids: string[];
  cls: number[];
  band: number[];
  prev: (string | undefined)[];
  pi: Float64Array;
  N: number;
  target: number[];
  strength: number[]; // 0 strong, 1 both, 2 weak
  groupMean: number;
};
type Tbl = {
  spec: Spec;
  leaves: number;
  assign: Uint8Array;
  V: Int16Array;
  sums: Float64Array;
  Q: Float64Array;
};

const NO_LEVEL: Level = { band: 0, u: Number.POSITIVE_INFINITY };

function makeSpec(slots: readonly Slot[], input: SmartInput): Spec {
  const fSlots = slots.filter(
    (s) => s.personId !== null && roleOfSlot(s.slot) === "F",
  );
  const unitNos = [...new Set(fSlots.map((s) => unitNoOf(s.slot)))].sort(
    (a, b) => a - b,
  );
  const K = unitNos.length;
  const size = new Array<number>(K).fill(0);
  const capC = new Array<number>(K).fill(0);
  const capW = new Array<number>(K).fill(0);
  const people: { id: string; cls: number }[] = [];
  for (const s of fSlots) {
    const k = unitNos.indexOf(unitNoOf(s.slot));
    size[k] = g(size, k) + 1;
    const cls = classOfSlot(s.slot);
    if (cls === 0) capC[k] = g(capC, k) + 1;
    else capW[k] = g(capW, k) + 1;
    people.push({ id: s.personId as string, cls });
  }
  people.sort(
    (a, b) => a.cls - b.cls || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const N = people.length;
  const levels = people.map((p) => input.levels[p.id]?.F ?? NO_LEVEL);
  const band = levels.map((l) => l.band as number);
  const target = unitTargets(size, "F");
  const strength = new Array<number>(N).fill(1);
  const S = sum(target);
  if (S > 0) {
    const sorted = [...band].sort((a, b) => b - a);
    const upper = g(sorted, S - 1);
    const lower = sorted[S] ?? upper;
    const cut = (upper + lower) / 2;
    levels.forEach((l, i) => {
      strength[i] = l.band - l.u > cut ? 0 : l.band + l.u < cut ? 2 : 1;
    });
  }
  const pi = new Float64Array(N * N);
  for (let i = 0; i < N; i++)
    for (let j = i + 1; j < N; j++) {
      const a = g(people, i).id;
      const b = g(people, j).id;
      const v = input.pairs[a < b ? `F:${a}|${b}` : `F:${b}|${a}`] ?? 0;
      pi[i * N + j] = v;
      pi[j * N + i] = v;
    }
  return {
    K,
    unitNos,
    size,
    capC,
    capW,
    ids: people.map((p) => p.id),
    cls: people.map((p) => p.cls),
    band,
    prev: people.map(
      (p) => input.players.find((q) => q.personId === p.id)?.previous,
    ),
    pi,
    N,
    target,
    strength,
    groupMean: mean(band),
  };
}

function evalLeaf(spec: Spec, assign: ArrayLike<number>, off: number) {
  const { K, N } = spec;
  const sums = new Array<number>(K).fill(0);
  const strong = new Array<number>(K).fill(0);
  const both = new Array<number>(K).fill(0);
  let q = 0;
  for (let i = 0; i < N; i++) {
    const k = g(assign, off + i);
    sums[k] = g(sums, k) + g(spec.band, i);
    if (g(spec.strength, i) === 0) strong[k] = g(strong, k) + 1;
    else if (g(spec.strength, i) === 1) both[k] = g(both, k) + 1;
    for (let j = i + 1; j < N; j++)
      if (g(assign, off + j) === k) q += g(spec.pi, i * N + j);
  }
  let v = 0;
  for (let k = 0; k < K; k++) {
    const t = g(spec.target, k);
    if (t > 0) {
      const d = g(strong, k);
      v += Math.max(0, d - t) + Math.max(0, t - d - g(both, k));
    }
  }
  return { v, sums, q };
}

function enumerate(spec: Spec): Tbl {
  const { K, N } = spec;
  const nC = spec.cls.filter((c) => c === 0).length;
  const nW = N - nC;
  let total = 1;
  for (let i = 2; i <= nC; i++) total *= i;
  let w = 1;
  for (let i = 2; i <= nW; i++) w *= i;
  for (const c of spec.capW) for (let i = 2; i <= c; i++) w /= i;
  total = Math.round(total * w);
  const assign = new Uint8Array(total * N);
  const cap = [Int32Array.from(spec.capC), Int32Array.from(spec.capW)];
  const cur = new Uint8Array(N);
  let leaf = 0;
  const place = (v: number) => {
    if (v === N) {
      assign.set(cur, leaf * N);
      leaf++;
      return;
    }
    const row = g(cap, g(spec.cls, v)) as Int32Array;
    for (let k = 0; k < K; k++) {
      if (g(row, k) === 0) continue;
      row[k] = g(row, k) - 1;
      cur[v] = k;
      place(v + 1);
      row[k] = g(row, k) + 1;
    }
  };
  place(0);
  const V = new Int16Array(leaf);
  const sums = new Float64Array(leaf * K);
  const Q = new Float64Array(leaf);
  for (let l = 0; l < leaf; l++) {
    const r = evalLeaf(spec, assign, l * N);
    V[l] = r.v;
    Q[l] = r.q;
    for (let k = 0; k < K; k++) sums[l * K + k] = g(r.sums, k);
  }
  return { spec, leaves: leaf, assign, V, sums, Q };
}

type Opt = {
  lambda: number;
  eps: number;
  mode: "plain" | "order" | "bent";
  gameId: string;
  c?: number;
  e?: number[]; // expected deviation each unit faces, band units
  delta?: number[]; // opponent profile
  P?: number[][]; // our unit k meets their unit j
};
const classOfPrev = (slot: string | undefined): number =>
  slot === undefined ? -2 : classOfSlot(slot);
const unitKeyOf = (slot: string | undefined): string =>
  slot === undefined ? "" : (/^[LP]\d+/.exec(slot)?.[0] ?? "");

function movedLabel(
  spec: Spec,
  assign: ArrayLike<number>,
  off: number,
): number {
  let m = 0;
  for (let i = 0; i < spec.N; i++) {
    const p = g(spec.prev, i);
    if (p === undefined) continue;
    const k = g(assign, off + i);
    if (
      classOfPrev(p) !== g(spec.cls, i) ||
      unitKeyOf(p) !== `L${g(spec.unitNos, k)}`
    )
      m++;
  }
  return m;
}
/** M_P of opponent.md: people whose position or unit-mates changed. */
function movedMates(
  spec: Spec,
  assign: ArrayLike<number>,
  off: number,
): number {
  let m = 0;
  for (let i = 0; i < spec.N; i++) {
    const p = g(spec.prev, i);
    if (p === undefined) continue;
    if (classOfPrev(p) !== g(spec.cls, i)) {
      m++;
      continue;
    }
    let same = true;
    for (let j = 0; j < spec.N && same; j++) {
      if (j === i) continue;
      const pj = g(spec.prev, j);
      if (pj === undefined) continue;
      const before = unitKeyOf(pj) === unitKeyOf(p) && classOfPrev(pj) !== -1;
      const after = g(assign, off + j) === g(assign, off + i);
      if (before !== after) same = false;
    }
    if (!same) m++;
  }
  return m;
}

/** The chosen leaf and its label moves, for one objective. */
function choose(
  tbl: Tbl,
  opt: Opt,
): { leaf: number; moved: number; v: number } {
  const { spec } = tbl;
  const { K, N } = spec;
  let vStar = Number.POSITIVE_INFINITY;
  for (let l = 0; l < tbl.leaves; l++) vStar = Math.min(vStar, g(tbl.V, l));
  const cand: number[] = [];
  for (let l = 0; l < tbl.leaves; l++) if (g(tbl.V, l) === vStar) cand.push(l);
  const bent = opt.mode === "bent";
  const bal = cand.map((l) => {
    let b = 0;
    for (let k = 0; k < K; k++) {
      const n = g(spec.size, k);
      if (n === 0) continue;
      const dev =
        g(tbl.sums, l * K + k) / n -
        spec.groupMean -
        (bent ? (opt.c ?? 0) * g(opt.e as number[], k) : 0);
      b += n * dev * dev;
    }
    return b;
  });
  const bRand = mean(bal);
  const energy = cand.map(
    (l, i) => (bRand > 1e-9 ? g(bal, i) / bRand : 0) - opt.lambda * g(tbl.Q, l),
  );
  const eStar = Math.min(...energy);
  const win = cand
    .map((l, i) => ({ l, e: g(energy, i) }))
    .filter((x) => x.e <= eStar + opt.eps + 1e-9);
  const grain = (x: number) => Math.round(x * 1e6);
  const orderCost = (l: number): number => {
    const delta = opt.delta as number[];
    const P = opt.P as number[][];
    let o = 0;
    for (let k = 0; k < K; k++) {
      const n = g(spec.size, k);
      if (n === 0) continue;
      const dev = g(tbl.sums, l * K + k) / n - spec.groupMean;
      for (let j = 0; j < delta.length; j++)
        o += g(g(P, k), j) * (dev - g(delta, j)) ** 2;
    }
    return o;
  };
  const keyed = win.map((x) => {
    const off = x.l * N;
    const ml = movedLabel(spec, tbl.assign, off);
    const e = grain(x.e);
    const key =
      opt.mode === "order"
        ? [grain(orderCost(x.l)), ml, e]
        : opt.mode === "bent"
          ? [movedMates(spec, tbl.assign, off), e, ml]
          : [ml, e];
    return { x, key, ml };
  });
  let best = g(keyed, 0);
  let bestHash = 0;
  const cmp = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++)
      if (g(a, i) !== g(b, i)) return g(a, i) - g(b, i);
    return 0;
  };
  const top = keyed.reduce((m, c) => (cmp(c.key, m.key) < 0 ? c : m), best);
  let first = true;
  for (const c of keyed) {
    if (cmp(c.key, top.key) !== 0) continue;
    const text = `${opt.gameId}|${Array.from(tbl.assign.subarray(c.x.l * N, c.x.l * N + N)).join("")}`;
    const h = fnv1a(text);
    if (first || h < bestHash) {
      best = c;
      bestHash = h;
      first = false;
    }
  }
  return { leaf: best.x.l, moved: best.ml, v: vStar };
}

/** Members (ids and unit numbers) for a leaf of the table. */
function membersOfLeaf(tbl: Tbl, leaf: number): Member[] {
  const { spec } = tbl;
  return spec.ids.map((id, i) => ({
    id,
    unit: g(spec.unitNos, g(tbl.assign, leaf * spec.N + i)),
    cls: g(spec.cls, i),
  }));
}

/** Does the engine's own arrangement lie inside the prototype's choice window? */
function parity(tbl: Tbl, slots: readonly Slot[], opt: Opt): boolean {
  const { spec } = tbl;
  const mine = new Uint8Array(spec.N);
  for (const s of slots) {
    if (s.personId === null || roleOfSlot(s.slot) !== "F") continue;
    const i = spec.ids.indexOf(s.personId);
    mine[i] = spec.unitNos.indexOf(unitNoOf(s.slot));
  }
  const r = evalLeaf(spec, mine, 0);
  let vStar = Number.POSITIVE_INFINITY;
  for (let l = 0; l < tbl.leaves; l++) vStar = Math.min(vStar, g(tbl.V, l));
  if (r.v !== vStar) return false;
  const cand: number[] = [];
  for (let l = 0; l < tbl.leaves; l++) if (g(tbl.V, l) === vStar) cand.push(l);
  const balOf = (sums: ArrayLike<number>, off: number) => {
    let b = 0;
    for (let k = 0; k < spec.K; k++) {
      const n = g(spec.size, k);
      if (n > 0) b += (g(sums, off + k) - n * spec.groupMean) ** 2 / n;
    }
    return b;
  };
  const bRand = mean(cand.map((l) => balOf(tbl.sums, l * spec.K)));
  const eOf = (b: number, q: number) =>
    (bRand > 1e-9 ? b / bRand : 0) - opt.lambda * q;
  const eStar = Math.min(
    ...cand.map((l) => eOf(balOf(tbl.sums, l * spec.K), g(tbl.Q, l))),
  );
  const eMine = eOf(balOf(r.sums, 0), r.q);
  if (eMine > eStar + opt.eps + 1e-9) return false;
  let minM = Number.POSITIVE_INFINITY;
  for (const l of cand)
    if (eOf(balOf(tbl.sums, l * spec.K), g(tbl.Q, l)) <= eStar + opt.eps + 1e-9)
      minM = Math.min(minM, movedLabel(spec, tbl.assign, l * spec.N));
  return movedLabel(spec, mine, 0) === minM;
}

// ---------------------------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------------------------
type Metrics = Map<string, number>;
/**
 * Per-unit observations, kept by seed and aligned across the values of one sweep. Units inside one seed share a
 * world, so the noise tests below use one mean per seed (clustered by seed), never the pooled units.
 */
const POOL = new Map<string, Map<number, number[]>>();
let POOL_SEED = 0;
const pool = (key: string, v: number) => {
  const bySeed = POOL.get(key) ?? new Map<number, number[]>();
  POOL.set(key, bySeed);
  const list = bySeed.get(POOL_SEED);
  if (list) list.push(v);
  else bySeed.set(POOL_SEED, [v]);
};
const skillFn = (w: World) => (id: string) =>
  (w.skaters.get(id) as Skater).skill;
const LAST_DAY = (GAMES - 1) * DAY;
const POSITIONS = ["F", "D"] as const;

function ratingMetrics(w: World, out: Metrics): void {
  const rho = (n: number, pos: Pos, field: "band" | "mu") => {
    const rhos: number[] = [];
    for (const team of w.teams) {
      const r = g(team.ratingsAfter, n);
      const byId = new Map(
        r.people
          .filter((p) => p.role === pos)
          .map((p) => [p.personId, p] as const),
      );
      const list = team.skaters.filter((s) => s.linked && s.pos === pos);
      if (list.length < 4) continue;
      const est = list.map((s) => {
        const p = byId.get(s.id);
        if (p === undefined) return field === "band" ? 0 : r.mu0[pos];
        return field === "band" ? p.level.band : p.mu;
      });
      rhos.push(
        spearman(
          est,
          list.map((s) => s.skill),
        ),
      );
    }
    return mean(rhos);
  };
  for (const n of [12, 24])
    for (const pos of POSITIONS) {
      out.set(`r1.band.${pos}.${n}`, rho(n, pos, "band"));
      out.set(`r1.mu.${pos}.${n}`, rho(n, pos, "mu"));
    }
  let maxMu = 0;
  let maxBand = 0;
  let updates = 0;
  let big = 0;
  for (const team of w.teams)
    for (let n = 0; n < GAMES; n++) {
      const a = g(team.ratingsAfter, n);
      const b = g(team.ratingsAfter, n + 1);
      const before = new Map(
        a.people.map((p) => [`${p.role}:${p.personId}`, p] as const),
      );
      // Only people with a row in this round's game count as updated.
      const played = new Set(
        team.evidence
          .filter((e) => e.day === n * DAY)
          .map((e) => `${e.role}:${e.personId}`),
      );
      for (const p of b.people) {
        if (!played.has(`${p.role}:${p.personId}`)) continue;
        const prev = before.get(`${p.role}:${p.personId}`);
        const dmu = Math.abs(p.mu - (prev?.mu ?? a.mu0[p.role]));
        const db = Math.abs(p.level.band - (prev?.level.band ?? 0));
        maxMu = Math.max(maxMu, dmu);
        maxBand = Math.max(maxBand, db);
        updates++;
        if (db >= 2) big++;
      }
    }
  out.set("r1.maxMu", maxMu);
  out.set("r1.maxBand", maxBand);
  out.set("r1.bigShare", big / updates);
  for (const pos of POSITIONS) {
    let rated = 0;
    let floor = 0;
    let top = 0;
    for (const team of w.teams)
      for (const p of g(team.ratingsAfter, GAMES).people) {
        if (p.role !== pos || !Number.isFinite(p.level.u)) continue;
        rated++;
        if (p.level.band === -2) floor++;
        if (p.level.band === 2) top++;
      }
    out.set(`r1.floor.${pos}`, floor / rated);
    out.set(`r1.ceiling.${pos}`, top / rated);
  }
}

function buildMeasures(w: World, tag: string, out: Metrics): void {
  const skill = skillFn(w);
  const DRAWS = 20;
  for (const kind of POSITIONS) {
    let bC = 0;
    let bR = 0;
    let hits = 0;
    let lines = 0;
    let hitsR = 0;
    for (const team of w.teams)
      for (let r = MATCH_FROM; r < GAMES; r++) {
        const members = membersOf(g(team.sideAt, r).detail.result.slots, kind);
        if (new Set(members.map((m) => m.unit)).size < 2) continue;
        const m = measure(members, skill, kind);
        const rng = rngFor(w.seed, "rand", tag, team.id, r, kind);
        let br = 0;
        let hr = 0;
        for (let d = 0; d < DRAWS; d++) {
          const mr = measure(randomised(rng, members), skill, kind);
          br += mr.b;
          hr += mr.hits;
        }
        bC += m.b;
        bR += br / DRAWS;
        hits += m.hits;
        lines += m.lines;
        hitsR += hr / DRAWS;
      }
    out.set(`${tag}.spread.${kind}`, bC / bR);
    out.set(`${tag}.hit.${kind}`, hits / lines);
    out.set(`${tag}.hitRandom.${kind}`, hitsR / lines);
  }
  // Line 1 against line 4 and against the last line (true skill, in standard deviations).
  let g14 = 0;
  let n14 = 0;
  let gLast = 0;
  let nLast = 0;
  let tiesF = 0;
  let tiesD = 0;
  let groupsF = 0;
  let groupsD = 0;
  for (const team of w.teams)
    for (let r = MATCH_FROM; r < GAMES; r++) {
      const side = g(team.sideAt, r);
      const members = membersOf(side.detail.result.slots, "F");
      const units = [...new Set(members.map((m) => m.unit))].sort(
        (a, b) => a - b,
      );
      const meanOf = (u: number) =>
        mean(members.filter((m) => m.unit === u).map((m) => skill(m.id)));
      if (units.length >= 3) {
        gLast += meanOf(g(units, 0)) - meanOf(g(units, units.length - 1));
        nLast++;
      }
      if (units.length >= 4) {
        g14 += meanOf(g(units, 0)) - meanOf(g(units, 3));
        n14++;
      }
      if (side.detail.forwards) {
        groupsF++;
        if (side.detail.forwards.ties > 1) tiesF++;
      }
      if (side.detail.defence) {
        groupsD++;
        if (side.detail.defence.ties > 1) tiesD++;
      }
    }
  out.set(`${tag}.line1v4`, n14 ? g14 / n14 : Number.NaN);
  out.set(`${tag}.line1v4.n`, n14);
  out.set(`${tag}.line1vLast`, gLast / nLast);
  out.set(`${tag}.ties.F`, tiesF / groupsF);
  out.set(`${tag}.ties.D`, tiesD / groupsD);
}

/** Players who spend half their games on the last line, and how far their rank is off, with and without mates. */
function bottomLine(w: World, out: Metrics): void {
  const acc = {
    bottom: { n: 0, s3: 0, a3: 0, s0: 0, a0: 0 },
    top: { n: 0, s3: 0, a3: 0, s0: 0, a0: 0 },
    all: { n: 0, s3: 0, a3: 0, s0: 0, a0: 0 },
  };
  for (const team of w.teams) {
    const list = team.skaters.filter((s) => s.linked && s.pos === "F");
    if (list.length < 5) continue;
    const plain = rateTeam(
      team.evidence.map((e) => ({ ...e, mates: [] })),
      LAST_DAY,
    );
    const withMates = g(team.ratingsAfter, GAMES);
    const estOf = (r: TeamRatings) =>
      list.map(
        (s) =>
          r.people.find((p) => p.personId === s.id && p.role === "F")?.mu ??
          r.mu0.F,
      );
    const denom = Math.max(list.length - 1, 1);
    const truth = ranksOf(list.map((s) => s.skill)).map((x) => x / denom);
    const r3 = ranksOf(estOf(withMates)).map((x) => x / denom);
    const r0 = ranksOf(estOf(plain)).map((x) => x / denom);
    list.forEach((s, i) => {
      let played = 0;
      let last = 0;
      let first = 0;
      for (let r = 0; r < GAMES; r++) {
        const slots = g(team.sideAt, r).detail.result.slots;
        const mine = slots.find(
          (x) => x.personId === s.id && roleOfSlot(x.slot) === "F",
        );
        if (!mine) continue;
        const nos = slots
          .filter((x) => x.personId !== null && roleOfSlot(x.slot) === "F")
          .map((x) => unitNoOf(x.slot));
        const hi = Math.max(...nos);
        played++;
        if (unitNoOf(mine.slot) === hi && hi >= 3) last++;
        if (unitNoOf(mine.slot) === 1 && hi >= 2) first++;
      }
      if (played < 8) return;
      const e3 = g(r3, i) - g(truth, i);
      const e0 = g(r0, i) - g(truth, i);
      const add = (a: typeof acc.all) => {
        a.n++;
        a.s3 += e3;
        a.a3 += Math.abs(e3);
        a.s0 += e0;
        a.a0 += Math.abs(e0);
      };
      add(acc.all);
      if (last / played >= 0.5) add(acc.bottom);
      if (first / played >= 0.5) add(acc.top);
    });
  }
  for (const [name, a] of Object.entries(acc)) {
    out.set(`bl.${name}.n`, a.n);
    out.set(`bl.${name}.signed.b3`, a.s3 / a.n);
    out.set(`bl.${name}.abs.b3`, a.a3 / a.n);
    out.set(`bl.${name}.signed.b0`, a.s0 / a.n);
    out.set(`bl.${name}.abs.b0`, a.a0 / a.n);
  }
}

// ---------------------------------------------------------------------------------------------
// Calibration sweeps
// ---------------------------------------------------------------------------------------------
const K_VALUES = [2, 3, 4, 5, 6, 8, 10];
const LAMBDAS = [0.05, 0.075, 0.1, 0.15, 0.2];
const EPSILONS = [0.02, 0.035, 0.05, 0.07, 0.1];
const DESIGN = { k: K_START.D, kF: K_START.F, lambda: 0.1, eps: 0.05 };

/** Predict later points per game from the first n games: error of the shrunk rating, by k. */
function sweepK(
  w: World,
  tag = "",
  positions: readonly Pos[] = POSITIONS,
): void {
  const splits = [12, 18];
  for (const pos of positions) {
    const original = kNow[pos];
    try {
      for (const team of w.teams)
        for (const split of splits) {
          const before = team.evidence.filter((e) => e.day < split * DAY);
          const after = team.evidence.filter(
            (e) => e.day >= split * DAY && e.role === pos,
          );
          const mine = team.skaters.filter((s) => s.linked && s.pos === pos);
          for (const k of K_VALUES) {
            kNow[pos] = k;
            const rated = rateTeam(before, (split - 1) * DAY);
            const mu = new Map(
              rated.people
                .filter((p) => p.role === pos)
                .map((p) => [p.personId, p.mu] as const),
            );
            let err = 0;
            let n = 0;
            for (const e of after) {
              const m = mu.get(e.personId);
              if (m === undefined) continue;
              err += (gameValue(e) - m) ** 2;
              n++;
            }
            pool(`${tag}k${pos}.mse|${k}`, n > 0 ? err / n : 0);
            const bands = mine.map(
              (s) =>
                rated.people.find((p) => p.personId === s.id && p.role === pos)
                  ?.level.band ?? 0,
            );
            pool(
              `${tag}k${pos}.rho|${k}`,
              mine.length >= 4
                ? spearman(
                    bands,
                    mine.map((s) => s.skill),
                  )
                : 0,
            );
          }
        }
    } finally {
      kNow[pos] = original;
    }
  }
}

const unitPairs = (members: readonly Member[]): [string, string][] => {
  const out: [string, string][] = [];
  const byUnit = new Map<number, string[]>();
  for (const m of members)
    byUnit.set(m.unit, [...(byUnit.get(m.unit) ?? []), m.id]);
  for (const ids of byUnit.values())
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) out.push([g(ids, i), g(ids, j)]);
  return out;
};

function sweepLambda(w: World, out: Metrics): void {
  const skill = skillFn(w);
  const cache = new Map<string, number>();
  for (const lam of LAMBDAS) {
    const scale = lam / DESIGN.lambda;
    const acc = {
      F: { b: 0, r: 0, hit: 0, lines: 0 },
      D: { b: 0, r: 0, hit: 0, lines: 0 },
    };
    let q = 0;
    let builds = 0;
    for (const team of w.teams)
      for (let r = MATCH_FROM; r < GAMES; r++) {
        const side = g(team.sideAt, r);
        const scaled: SmartInput = {
          ...side.input,
          pairs: Object.fromEntries(
            Object.entries(side.input.pairs).map(([k, v]) => [k, v * scale]),
          ),
        };
        const slots = buildSmartDetailed(scaled).result.slots;
        builds++;
        let ratio = 0;
        for (const kind of POSITIONS) {
          const members = membersOf(slots, kind);
          if (new Set(members.map((m) => m.unit)).size < 2) continue;
          const m = measure(members, skill, kind);
          const key = `${team.id}|${r}|${kind}`;
          let rand = cache.get(key);
          if (rand === undefined) {
            const rng = rngFor(w.seed, "lam", team.id, r, kind);
            rand = mean(
              Array.from(
                { length: 12 },
                () => measure(randomised(rng, members), skill, kind).b,
              ),
            );
            cache.set(key, rand);
          }
          const a = acc[kind];
          a.b += m.b;
          a.r += rand;
          a.hit += m.hits;
          a.lines += m.lines;
          for (const [x, y] of unitPairs(members))
            q += side.input.pairs[pairKey(kind, x, y)] ?? 0;
          if (kind === "F") ratio = rand > 0 ? m.b / rand : 0;
        }
        pool(`lam.b|${lam}`, ratio);
      }
    out.set(`lam.spread.F|${lam}`, acc.F.b / acc.F.r);
    out.set(`lam.spread.D|${lam}`, acc.D.b / acc.D.r);
    out.set(`lam.hit.F|${lam}`, acc.F.hit / acc.F.lines);
    out.set(`lam.q|${lam}`, q / builds);
  }
}

function sweepEpsilon(w: World, out: Metrics): void {
  const skill = skillFn(w);
  const sums = new Map<
    number,
    { b: number; r: number; m: number; hit: number; lines: number }
  >();
  for (const e of EPSILONS) sums.set(e, { b: 0, r: 0, m: 0, hit: 0, lines: 0 });
  let sets = 0;
  let parityOk = 0;
  let identical = 0;
  for (const team of w.teams)
    for (let r = MATCH_FROM; r < GAMES; r++) {
      const side = g(team.sideAt, r);
      const slots = side.detail.result.slots;
      const spec = makeSpec(slots, side.input);
      if (spec.K < 2) continue;
      const tbl = enumerate(spec);
      const base: Opt = {
        lambda: DESIGN.lambda,
        eps: DESIGN.eps,
        mode: "plain",
        gameId: side.input.gameId,
      };
      sets++;
      if (parity(tbl, slots, base)) parityOk++;
      const rng = rngFor(w.seed, "eps", team.id, r);
      const members0 = membersOfLeaf(tbl, 0);
      const rand = mean(
        Array.from(
          { length: 12 },
          () => measure(randomised(rng, members0), skill, "F").b,
        ),
      );
      const chosen = choose(tbl, base);
      const mine = membersOfLeaf(tbl, chosen.leaf);
      const engineUnits = new Map<string, number>();
      for (const s of slots)
        if (s.personId !== null && roleOfSlot(s.slot) === "F")
          engineUnits.set(s.personId, unitNoOf(s.slot));
      if (mine.every((m) => engineUnits.get(m.id) === m.unit)) identical++;
      for (const e of EPSILONS) {
        const c = choose(tbl, { ...base, eps: e });
        const m = measure(membersOfLeaf(tbl, c.leaf), skill, "F");
        const a = sums.get(e) as {
          b: number;
          r: number;
          m: number;
          hit: number;
          lines: number;
        };
        a.b += m.b;
        a.r += rand;
        a.m += c.moved;
        a.hit += m.hits;
        a.lines += m.lines;
        pool(`eps.b|${e}`, rand > 0 ? m.b / rand : 0);
        pool(`eps.m|${e}`, c.moved);
      }
    }
  for (const [e, a] of sums) {
    out.set(`eps.spread|${e}`, a.b / a.r);
    out.set(`eps.moved|${e}`, a.m / sets);
    out.set(`eps.hit|${e}`, a.hit / a.lines);
  }
  out.set("eps.parity", parityOk / sets);
  out.set("eps.identical", identical / sets);
  out.set("eps.sets", sets);
}

// ---------------------------------------------------------------------------------------------
// PROTOTYPE: division data (design.md section I). Rows of every stored sheet, both sides.
// ---------------------------------------------------------------------------------------------
type Index = {
  bySkater: Map<string, Row[]>;
  divGames: Map<number, Game[]>;
};
function indexOf(w: World): Index {
  const bySkater = new Map<string, Row[]>();
  const divGames = new Map<number, Game[]>();
  for (const game of w.games) {
    divGames.set(game.division, [...(divGames.get(game.division) ?? []), game]);
    for (const row of game.rows) {
      const list = bySkater.get(row.id);
      if (list) list.push(row);
      else bySkater.set(row.id, [row]);
    }
  }
  return { bySkater, divGames };
}

const FULL_DIVISION_TEAMS = Math.floor(TEAMS / DIVISION_SIZE) * DIVISION_SIZE;

function scopeGames(
  w: World,
  ix: Index,
  team: TeamState,
  n: number,
  stage: "A" | "B",
): Game[] {
  if (stage === "B")
    return (ix.divGames.get(team.division) ?? []).filter(
      (x) => x.round < n && x.sheet,
    );
  const out: Game[] = [];
  for (let r = 0; r < n; r++) {
    const x = w.games[g(team.gameAt, r)] as Game;
    if (x.sheet) out.push(x);
  }
  return out;
}

/** Season lines per skater from stored rows, in the shape prior.ts takes; lambda 1 is our own division. */
function linesOf(
  rows: readonly {
    id: string;
    g: number;
    a1: number;
    a2: number;
    pim: number;
  }[],
  lambda = 1,
): PooledLine[] {
  const by = new Map<string, SkaterLine>();
  for (const r of rows) {
    const line = by.get(r.id) ?? { games: 0, goals: 0, assists: 0, pim: 0 };
    line.games += 1;
    line.goals += r.g;
    line.assists += r.a1 + r.a2;
    line.pim += r.pim;
    by.set(r.id, line);
  }
  return [...by.values()].map((line) => ({ ...line, lambda }));
}

function divisionMetrics(w: World, ix: Index, out: Metrics): void {
  type Acc = { rho: number[] };
  const acc = new Map<string, Acc>();
  const at = (key: string): Acc => {
    let a = acc.get(key);
    if (!a) {
      a = { rho: [] };
      acc.set(key, a);
    }
    return a;
  };
  for (const team of w.teams.slice(0, FULL_DIVISION_TEAMS))
    for (const n of [12, 24])
      for (const pos of POSITIONS) {
        const list = team.skaters.filter((s) => s.linked && s.pos === pos);
        if (list.length < 4) continue;
        const rated = g(team.ratingsAfter, n);
        const byId = new Map(
          rated.people
            .filter((p) => p.role === pos)
            .map((p) => [p.personId, p] as const),
        );
        const truth = list.map((s) => s.skill);
        at(`today|${pos}|${n}`).rho.push(
          spearman(
            list.map((s) => byId.get(s.id)?.level.band ?? 0),
            truth,
          ),
        );
        for (const stage of ["A", "B"] as const) {
          const rows = scopeGames(w, ix, team, n, stage).flatMap((x) => x.rows);
          const evidence = team.evidence.filter((e) => e.day <= (n - 1) * DAY);
          const withPrior = rateTeam(
            evidence,
            (n - 1) * DAY,
            priorOf(linesOf(rows)),
          );
          const byIdP = new Map(
            withPrior.people
              .filter((p) => p.role === pos)
              .map((p) => [p.personId, p.level.band] as const),
          );
          at(`${stage}|${pos}|${n}`).rho.push(
            spearman(
              list.map((s) => byIdP.get(s.id) ?? 0),
              truth,
            ),
          );
        }
      }
  for (const [key, a] of acc) {
    out.set(`div.rho|${key}`, mean(a.rho));
  }

  // A player who changes team at round 12: what do his old rows add to m new games?
  const ROUND = 12;
  const MS = [0, 3, 6];
  // The division's own prior from the rows so far.
  const base = priorOf(
    linesOf(w.games.flatMap((x) => (x.round < ROUND ? x.rows : []))),
  ).baseline ?? { ...BASELINE_PRIOR };
  const pick = rngFor(w.seed, "arrive");
  const acc2 = new Map<
    string,
    { mu: number[]; skill: number[]; carried: number[] }
  >();
  for (const team of w.teams.slice(0, FULL_DIVISION_TEAMS))
    for (const s of team.skaters) {
      const rows = ix.bySkater.get(s.id) ?? [];
      const fresh = rows.filter((r) => r.round >= ROUND);
      if (fresh.length < 6) continue;
      const mates = w.teams
        .slice(
          team.division * DIVISION_SIZE,
          (team.division + 1) * DIVISION_SIZE,
        )
        .filter((t) => t.id !== team.id);
      const target = g(mates, Math.floor(pick() * mates.length)).id;
      const old = rows.filter((r) => r.round < ROUND);
      const oldA = old.filter((r) =>
        (w.games[r.gi] as Game).teams.includes(target),
      );
      const pos = s.pos;
      for (const m of MS) {
        const now = m === 0 ? ROUND : g(fresh, m - 1).round + 1;
        const mu = (use: readonly Row[], from: readonly Row[]) => {
          const games = use.map((r) => ({
            w: ageWeight((now - r.round) * DAY),
            y: r.y,
          }));
          const [line] = linesOf(from);
          if (line) {
            const { w, y } = carriedGame(line, 0, 0);
            games.push({ w, y });
          }
          return rateRoleNow(pos, base[pos], games).mu;
        };
        const newRows = fresh.slice(0, m);
        for (const [name, from] of [
          ["today", []],
          ["A", oldA],
          ["B", old],
        ] as const) {
          const key = `${name}|${pos}|${m}`;
          let a = acc2.get(key);
          if (!a) {
            a = { mu: [], skill: [], carried: [] };
            acc2.set(key, a);
          }
          a.mu.push(mu(newRows, from));
          a.skill.push(s.skill);
          a.carried.push(from.length);
        }
      }
    }
  for (const [key, a] of acc2) {
    out.set(`carry.rho|${key}`, spearman(a.mu, a.skill));
    out.set(`carry.rows|${key}`, mean(a.carried));
  }
}

// ---------------------------------------------------------------------------------------------
// PROTOTYPE: forward or defence from the stat profile (opponent.md section 1)
// ---------------------------------------------------------------------------------------------
type Fit = { a: number; b: number; th: [number, number, number] };
type Calib = { pi0: number; F: Fit; D: Fit };
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Fitted on the linked people of the teams whose id has parity `fit`: a held-out fold for the other teams. */
function calibrate(w: World, ix: Index, before: number, fit: number): Calib {
  const stats = { F: [] as number[][], D: [] as number[][] };
  for (const s of w.skaters.values()) {
    if (!s.linked || s.team % 2 !== fit) continue;
    const rows = (ix.bySkater.get(s.id) ?? []).filter((r) => r.round < before);
    if (rows.length === 0) continue;
    stats[s.pos].push([
      rows.length,
      sum(rows.map((r) => r.g)),
      sum(rows.map((r) => r.a1)),
      sum(rows.map((r) => r.a2)),
    ]);
  }
  const defaults = {
    F: { m: 0.6, share: [0.45, 0.3, 0.25] },
    D: { m: 0.35, share: [0.25, 0.4, 0.35] },
  };
  const fitRole = (pos: Pos): Fit => {
    const list = stats[pos];
    const d = defaults[pos];
    if (list.length < (pos === "F" ? 30 : 15)) {
      const b = 2 / d.m;
      return {
        a: 2,
        b,
        th: [8 * g(d.share, 0), 8 * g(d.share, 1), 8 * g(d.share, 2)],
      };
    }
    const n = sum(list.map((x) => g(x, 0)));
    const pts = sum(list.map((x) => g(x, 1) + g(x, 2) + g(x, 3)));
    const m = pts / n;
    const rates = list.map((x) => (g(x, 1) + g(x, 2) + g(x, 3)) / g(x, 0));
    const noise = m * mean(list.map((x) => 1 / g(x, 0)));
    const v = Math.max(sd(rates) ** 2 - noise, 0.01 * m * m);
    const b = m / v;
    const tot = Math.max(pts, 1);
    const share = [1, 2, 3].map((i) =>
      Math.max(sum(list.map((x) => g(x, i))) / tot, 0.02),
    );
    return {
      a: m * b,
      b,
      th: [8 * g(share, 0), 8 * g(share, 1), 8 * g(share, 2)],
    };
  };
  const nF = stats.F.length;
  const nD = stats.D.length;
  return {
    pi0: nF + nD > 0 ? nF / (nF + nD) : 2 / 3,
    F: fitRole("F"),
    D: fitRole("D"),
  };
}

function logLik(f: Fit, n: number, gg: number, a1: number, a2: number): number {
  const c = gg + a1 + a2;
  const nb =
    lgamma(c + f.a) -
    lgamma(f.a) -
    lgamma(c + 1) +
    f.a * Math.log(f.b / (f.b + n)) +
    c * Math.log(n / (f.b + n));
  const t = sum(f.th);
  const dm =
    lgamma(t) -
    lgamma(t + c) +
    lgamma(gg + g(f.th, 0)) -
    lgamma(g(f.th, 0)) +
    lgamma(a1 + g(f.th, 1)) -
    lgamma(g(f.th, 1)) +
    lgamma(a2 + g(f.th, 2)) -
    lgamma(g(f.th, 2));
  return nb + dm;
}
const probF = (
  c: Calib,
  n: number,
  gg: number,
  a1: number,
  a2: number,
): number =>
  n <= 0
    ? c.pi0
    : sigmoid(
        Math.log(c.pi0 / (1 - c.pi0)) +
          0.7 * (logLik(c.F, n, gg, a1, a2) - logLik(c.D, n, gg, a1, a2)),
      );

function positionMetrics(w: World, ix: Index, out: Metrics): void {
  const bins: [string, number, number][] = [
    ["3-5", 3, 5],
    ["6-9", 6, 9],
    ["10-14", 10, 14],
    ["15-24", 15, 24],
  ];
  const acc = new Map<
    string,
    { n: number; right: number; fwd: number; outN: number; outRight: number }
  >();
  const slot = (k: string) => {
    let a = acc.get(k);
    if (!a) {
      a = { n: 0, right: 0, fwd: 0, outN: 0, outRight: 0 };
      acc.set(k, a);
    }
    return a;
  };
  // Fitted on the linked people of one half of the teams, scored on every skater of the other half.
  for (const cut of [6, 12, 18, 24])
    for (const fit of [0, 1]) {
      const calib = calibrate(w, ix, cut, fit);
      for (const s of w.skaters.values()) {
        if (s.team % 2 === fit) continue;
        const rows = (ix.bySkater.get(s.id) ?? []).filter((r) => r.round < cut);
        const gp = rows.length;
        const bin = bins.find((b) => gp >= b[1] && gp <= b[2]);
        if (!bin) continue;
        const p = probF(
          calib,
          gp,
          sum(rows.map((r) => r.g)),
          sum(rows.map((r) => r.a1)),
          sum(rows.map((r) => r.a2)),
        );
        const right = (p >= 0.5 ? "F" : "D") === s.pos ? 1 : 0;
        for (const key of [bin[0], "all"]) {
          const a = slot(key);
          a.n++;
          a.right += right;
          a.fwd += s.pos === "F" ? 1 : 0;
          if (p < 0.4 || p > 0.8) {
            a.outN++;
            a.outRight += right;
          }
        }
      }
    }
  for (const [key, a] of acc) {
    out.set(`pf.acc|${key}`, a.right / a.n);
    out.set(`pf.fwd|${key}`, a.fwd / a.n);
    out.set(`pf.n|${key}`, a.n);
    out.set(`pf.outShare|${key}`, a.outN / a.n);
    out.set(`pf.outAcc|${key}`, a.outN > 0 ? a.outRight / a.outN : Number.NaN);
  }
}

// ---------------------------------------------------------------------------------------------
// PROTOTYPE: opponent profile and matchup (opponent.md sections 1 and 2)
// ---------------------------------------------------------------------------------------------
const quantise = (x: number, step: number) => Math.round(x / step) * step;
const lcm = (a: number, b: number) => {
  let x = a;
  let y = b;
  while (y) [x, y] = [y, x % y];
  return (a * b) / x;
};
/** Our unit k meets their unit j in order over lcm(K, K') shifts. */
function rotation(K: number, J: number): number[][] {
  const L = lcm(K, J);
  const R = Array.from({ length: K }, () => new Array<number>(J).fill(0));
  for (let s = 0; s < L; s++) {
    const row = g(R, s % K);
    row[s % J] = g(row, s % J) + 1 / L;
  }
  return R;
}
const faced = (
  R: readonly (readonly number[])[],
  delta: readonly number[],
  rho: number,
) => R.map((row) => rho * sum(row.map((x, j) => x * g(delta, j))));

function profileFor(
  w: World,
  ix: Index,
  calibs: Map<string, Calib>,
  ourT: number,
  oppT: number,
  r: number,
  stage: "A" | "B",
): number[] | null {
  const ours = g(w.teams, ourT);
  const wOf = (round: number) => ageWeight((r - round) * DAY);
  const seen = scopeGames(w, ix, ours, r, stage);
  const oppGames = seen.filter((x) => x.teams.includes(oppT));
  if (oppGames.length === 0) return null;
  let sw = 0;
  let swy = 0;
  for (const x of seen)
    for (const row of x.rows) {
      sw += wOf(row.round);
      swy += wOf(row.round) * row.y;
    }
  const mu0 = (swy + BASELINE_WEIGHT * 0.45) / (sw + BASELINE_WEIGHT);
  const per = new Map<
    string,
    { n: number; sy: number; g: number; a1: number; a2: number }
  >();
  let sheetW = 0;
  const counts: number[] = [];
  for (const x of oppGames) {
    const wt = wOf(x.round);
    sheetW += wt;
    let dressed = 0;
    for (const row of x.rows) {
      if (row.team !== oppT) continue;
      dressed++;
      const e = per.get(row.id) ?? { n: 0, sy: 0, g: 0, a1: 0, a2: 0 };
      e.n += wt;
      e.sy += wt * row.y;
      e.g += wt * row.g;
      e.a1 += wt * row.a1;
      e.a2 += wt * row.a2;
      per.set(row.id, e);
    }
    counts.push(dressed);
  }
  const nHat = Math.round(mean(counts));
  const cal = calibs.get(`${r}|${oppT % 2}`) as Calib; // fitted on the other half of the teams
  type Item = { d: number; f: number; dm: number; eff: number; key: number };
  const items: Item[] = [];
  let pfs: { p: number; a: number; d: number; eff: number; key: number }[] = [];
  for (const [id, e] of per) {
    const mu = (14 * mu0 + e.sy) / (14 + e.n);
    pfs.push({
      p: probF(cal, e.n, e.g, e.a1, e.a2),
      a: (e.n + 0.5) / (sheetW + 1),
      d: (mu - mu0) / SKATER_WIDTH,
      eff: e.n,
      key: fnv1a(`${ourT}|${r}|${id}`),
    });
  }
  const outside = sum(
    pfs.filter((x) => x.p < 0.4 || x.p > 0.8).map((x) => x.a * x.p),
  );
  const total = sum(pfs.map((x) => x.a * x.p));
  if (total <= 0 || outside < total / 2)
    pfs = pfs.map((x) => ({ ...x, p: cal.pi0 }));
  for (const x of pfs)
    items.push({
      d: x.d,
      f: x.a * x.p,
      dm: x.a * (1 - x.p),
      eff: x.eff,
      key: x.key,
    });
  const missing = Math.max(0, nHat - sum(pfs.map((x) => x.a)));
  if (missing > 0)
    items.push({
      d: 0,
      f: missing * cal.pi0,
      dm: missing * (1 - cal.pi0),
      eff: 0,
      key: 0,
    });
  const fMass = sum(items.map((x) => x.f));
  if (fMass <= 0) return null;
  const c = sum(items.filter((x) => x.eff >= 3).map((x) => x.f)) / fMass;
  const pairs = clamp(Math.round(nHat / 5), 1, 3);
  const lines = clamp(Math.floor((nHat - 2 * pairs) / 3), 1, 4);
  items.sort((a, b) => b.d - a.d || a.key - b.key);
  const width = fMass / lines;
  const delta: number[] = [];
  for (let j = 0; j < lines; j++) {
    const lo = j * width;
    const hi = lo + width;
    let cum = 0;
    let mass = 0;
    let acc = 0;
    for (const x of items) {
      const overlap = Math.max(0, Math.min(hi, cum + x.f) - Math.max(lo, cum));
      mass += overlap;
      acc += overlap * x.d;
      cum += x.f;
    }
    delta.push(mass > 0 ? acc / mass : 0);
  }
  const centre = mean(delta);
  const q = delta.map((x) => quantise(x - centre, 0.25));
  if (c < 0.5 || nHat < 8 || Math.max(...q) - Math.min(...q) < 0.5) return null;
  return q;
}

type Arm = { name: string; leaf: number | null };
type Cell = {
  n: number;
  mm: number[];
  gd: number[];
  hits: number;
  lines: number;
  b: number;
  r: number;
};
const RHOS = [0.3, 0.5, 0.7];
const CS = [0.25, 0.5, 0.75, 1];
const RHO_BUILD = 0.5;
const ARM_NAMES = ["today", "order", "c0", ...CS.map((c) => `c${c}`)];

function matchupMetrics(w: World, ix: Index, out: Metrics): void {
  const skill = skillFn(w);
  const calibs = new Map<string, Calib>();
  for (let r = MATCH_FROM; r < GAMES; r++)
    for (const fit of [0, 1])
      calibs.set(`${r}|${1 - fit}`, calibrate(w, ix, r, fit));
  const cells = new Map<string, Cell>();
  const cell = (k: string): Cell => {
    let c = cells.get(k);
    if (!c) {
      c = { n: 0, mm: [0, 0, 0], gd: [0, 0, 0], hits: 0, lines: 0, b: 0, r: 0 };
      cells.set(k, c);
    }
    return c;
  };
  const sets = {
    all: 0,
    openA: 0,
    openB: 0,
    openT: 0,
    sameA: 0,
    sameB: 0,
    sameT: 0,
    same: 0,
  };
  // How often the spread gate opens, by whether the opponent's true lines are stacked or flat.
  const gate = new Map<string, { n: number; open: number }>();
  for (const team of w.teams.slice(0, FULL_DIVISION_TEAMS))
    for (let r = MATCH_FROM; r < GAMES; r++) {
      // Only SmartMatch teams are scored: a Traditional team's "today" is not the SmartMatch objective.
      if (team.style !== "smartmatch") continue;
      const side = g(team.sideAt, r);
      const slots = side.detail.result.slots;
      const spec = makeSpec(slots, side.input);
      if (spec.K < 2) continue;
      const tbl = enumerate(spec);
      const oppId = g(team.oppAt, r);
      const opp = g(w.teams, oppId);
      const oppSide = g(opp.sideAt, r);
      const oppF = oppSide.detail.result.slots.filter(
        (s) => s.personId !== null && roleOfSlot(s.slot) === "F",
      );
      const oppNos = [...new Set(oppF.map((s) => unitNoOf(s.slot)))].sort(
        (a, b) => a - b,
      );
      const J = oppNos.length;
      const R = rotation(spec.K, J);
      const base: Opt = {
        lambda: DESIGN.lambda,
        eps: DESIGN.eps,
        mode: "plain",
        gameId: side.input.gameId,
      };
      const today = choose(tbl, base).leaf;
      sets.all++;
      const same = spec.K === J;
      if (same) sets.same++;
      // The opponent's real units, and the same people with their lines randomised.
      const natural = oppNos.map((no) =>
        oppF
          .filter((s) => unitNoOf(s.slot) === no)
          .map((s) => s.personId as string),
      );
      const rng = rngFor(w.seed, "oppshuffle", team.id, r);
      const flat = shuffled(rng, natural.flat());
      let at = 0;
      const random = natural.map((u) => {
        const part = flat.slice(at, at + u.length);
        at += u.length;
        return part;
      });
      const scenarios: [string, string[][]][] = [
        [opp.style === "traditional" ? "stacked" : "flat", natural],
        ["random", random],
      ];
      const bandMeans = (units: string[][]) => {
        const b = units.map((u) =>
          mean(u.map((id) => oppSide.input.levels[id]?.F?.band ?? 0)),
        );
        const c = mean(b);
        return b.map((x) => quantise(x - c, 0.25));
      };
      const rand = mean(
        Array.from(
          { length: 8 },
          () => measure(randomised(rng, membersOfLeaf(tbl, 0)), skill, "F").b,
        ),
      );
      const profiles = {
        A: profileFor(w, ix, calibs, team.id, oppId, r, "A"),
        B: profileFor(w, ix, calibs, team.id, oppId, r, "B"),
      };
      for (const stage of ["A", "B"] as const) {
        const kind = `${stage}|${opp.style === "traditional" ? "stacked" : "flat"}`;
        const e = gate.get(kind) ?? { n: 0, open: 0 };
        e.n++;
        const d = profiles[stage];
        if (
          d !== null &&
          d.length === J &&
          Math.max(...d) - Math.min(...d) >= 0.5
        )
          e.open++;
        gate.set(kind, e);
      }
      const arms = (delta: number[] | null): Arm[] => {
        if (delta === null || delta.length !== J) return [];
        const P = R.map((row) =>
          row.map((x) => RHO_BUILD * x + (1 - RHO_BUILD) / J),
        );
        const e = faced(R, delta, RHO_BUILD);
        const o = { ...base, delta, P, e };
        const list: Arm[] = [
          { name: "order", leaf: choose(tbl, { ...o, mode: "order" }).leaf },
          { name: "c0", leaf: choose(tbl, { ...o, mode: "bent", c: 0 }).leaf },
        ];
        for (const c of CS)
          list.push({
            name: `c${c}`,
            leaf: choose(tbl, { ...o, mode: "bent", c }).leaf,
          });
        return list;
      };
      const evaluate = (leaf: number, units: string[][], rhoTrue: number) => {
        const mine = membersOfLeaf(tbl, leaf);
        const ours = spec.unitNos.map((no) =>
          mine.filter((m) => m.unit === no).map((m) => skill(m.id)),
        );
        const all = ours.flat();
        const gm = mean(all);
        const s = ours.map((u) => mean(u) - gm);
        const theirs = units.map((u) => u.map(skill));
        const om = mean(theirs.flat());
        const o = theirs.map((u) => mean(u) - om);
        let mm = 0;
        let gd = 0;
        for (let k = 0; k < spec.K; k++)
          for (let j = 0; j < J; j++) {
            const p = rhoTrue * g(g(R, k), j) + (1 - rhoTrue) / J;
            mm += (p * (g(s, k) - g(o, j)) ** 2) / spec.K;
            gd +=
              (p *
                2 *
                Math.sinh(
                  (GEN.lineWeight * (sum(g(ours, k)) - sum(g(theirs, j)))) / 2,
                ) *
                GEN.teamGoals) /
              spec.K;
          }
        return { mm, gd };
      };
      const oracle = (units: string[][]) => bandMeans(units);
      for (const stage of ["A", "B", "T"] as const) {
        for (const [scen, units] of scenarios) {
          const delta = stage === "T" ? oracle(units) : profiles[stage];
          const open =
            delta !== null &&
            delta.length === J &&
            Math.max(...delta) - Math.min(...delta) >= 0.5;
          if (stage !== "T" && scen === scenarios[0]?.[0]) {
            if (open) {
              sets[`open${stage}`]++;
              if (same) sets[`same${stage}`]++;
            }
          }
          // A shut gate runs today's code, so every arm equals today there.
          const list: Arm[] = open
            ? [{ name: "today", leaf: today }, ...arms(delta)]
            : ARM_NAMES.map((name) => ({ name, leaf: today }));
          const subsets = [
            "all",
            ...(open ? ["open"] : []),
            ...(open && same ? ["openSame"] : []),
          ];
          for (const arm of list) {
            const leaf = arm.leaf as number;
            const m = measure(membersOfLeaf(tbl, leaf), skill, "F");
            const evals = RHOS.map((rh) => evaluate(leaf, units, rh));
            for (const sub of subsets) {
              const cl = cell(`${stage}|${scen}|${sub}|${arm.name}`);
              cl.n++;
              evals.forEach((ev, i) => {
                cl.mm[i] = g(cl.mm, i) + ev.mm;
                cl.gd[i] = g(cl.gd, i) + ev.gd;
              });
              cl.hits += m.hits;
              cl.lines += m.lines;
              cl.b += m.b;
              cl.r += rand;
            }
          }
        }
      }
    }
  for (const [kind, e] of gate) out.set(`m5.gate|${kind}`, e.open / e.n);
  out.set("m5.sets", sets.all);
  out.set("m5.same", sets.same / sets.all);
  out.set("m5.open|A", sets.openA / sets.all);
  out.set("m5.open|B", sets.openB / sets.all);
  for (const [key, c] of cells) {
    out.set(`m5.n|${key}`, c.n);
    RHOS.forEach((rh, i) => {
      out.set(`m5.mm|${key}|${rh}`, g(c.mm, i) / c.n);
      out.set(`m5.gd|${key}|${rh}`, g(c.gd, i) / c.n);
    });
    out.set(`m5.hit|${key}`, c.lines > 0 ? c.hits / c.lines : Number.NaN);
    out.set(`m5.spread|${key}`, c.r > 0 ? c.b / c.r : Number.NaN);
  }
}

// ---------------------------------------------------------------------------------------------
// PROTOTYPE: borrowing from other divisions (design.md I.5 as revised in I.6)
// An upper division of 6 teams, and a lower division of 6: two established teams that have played the upper
// division, and four new teams with no games. Scoring follows one Poisson ladder: the lower division scores
// 0.86 and concedes 6.29 a game against the upper one, against 3.35 a side inside it.
// ---------------------------------------------------------------------------------------------
const LADDER = 6; // teams per division; upper teams are 0-5, lower teams 6-11
const ESTABLISHED = 2; // lower teams 6 and 7 have played the upper division
const UPPER_ROUNDS = 11;
const LOWER_ROUNDS = 20;
const CROSS_GAMES = 7; // per established lower team
const TEAM_DEV = 0.15; // sd of a team's attack and defence inside its division (log scale)
const LADDER_ATT = Math.log(0.86 / GEN.teamGoals); // lower attack minus upper defence
const LADDER_DEF = -Math.log(6.29 / GEN.teamGoals); // lower defence (negative: it concedes more)

type LRow = {
  team: number;
  opp: number;
  round: number;
  id: string;
  role: Role;
  y: number;
  g: number;
  a1: number;
  a2: number;
  pim: number;
};
type LGame = { a: number; b: number; ga: number; gb: number; round: number };
type Ladder = {
  rows: LRow[];
  games: LGame[]; // all games, with the round inside their division (cross games have round -1)
  skaters: Map<string, Skater>;
  byTeam: Skater[][];
};

function ladderWorld(seed: number, lowerSd: number): Ladder {
  const skaters = new Map<string, Skater>();
  const byTeam: Skater[][] = [];
  const att: number[] = [];
  const def: number[] = [];
  for (let t = 0; t < 2 * LADDER; t++) {
    const list = makeSkaters(seed, t, t < LADDER ? 1 : lowerSd);
    for (const s of list) skaters.set(s.id, s);
    byTeam.push(list);
    const rng = rngFor(seed, "dev", t);
    const lower = t >= LADDER;
    att.push((lower ? LADDER_ATT : 0) + TEAM_DEV * normal(rng));
    def.push((lower ? LADDER_DEF : 0) + TEAM_DEV * normal(rng));
  }
  const rows: LRow[] = [];
  const games: LGame[] = [];
  const play = (a: number, b: number, round: number, tag: string) => {
    const sides = [a, b].map((t, i) => {
      const o = i === 0 ? b : a;
      const rng = rngFor(seed, "lat", tag, t);
      const here = g(byTeam, t).filter(() => rng() < GEN.attendance);
      const order = shuffled(rng, here);
      const fwd = order.filter((s) => s.pos === "F").slice(0, 12);
      const dfn = order.filter((s) => s.pos === "D").slice(0, 6);
      const slots: Slot[] = [
        ...fwd.map((s, k) => ({
          slot: `L${Math.floor(k / 3) + 1}${["C", "W1", "W2"][k % 3]}`,
          position: (k % 3 === 0 ? "C" : "W") as Slot["position"],
          personId: s.id,
          locked: false,
        })),
        ...dfn.map((s, k) => ({
          slot: `P${Math.floor(k / 2) + 1}${k % 2 === 0 ? "L" : "R"}`,
          position: "D" as Slot["position"],
          personId: s.id,
          locked: false,
        })),
      ];
      const rate = GEN.teamGoals * Math.exp(g(att, t) - g(def, o));
      const played = playSide(
        rngFor(seed, "lgoals", tag, t),
        slots,
        skaters,
        rate,
      );
      return { t, o, played };
    });
    const [s0, s1] = sides as [(typeof sides)[0], (typeof sides)[0]];
    games.push({
      a,
      b,
      ga: s0.played.goals.length,
      gb: s1.played.goals.length,
      round,
    });
    for (const side of sides)
      for (const app of side.played.apps)
        rows.push({
          team: side.t,
          opp: side.o,
          round,
          id: app.id,
          role: app.role,
          g: app.credits.filter((c) => c.as === "G").length,
          a1: app.credits.filter((c) => c.as === "A1").length,
          a2: app.credits.filter((c) => c.as === "A2").length,
          pim: app.pim,
          y: gameValue({
            gameId: "",
            personId: app.id,
            role: app.role,
            day: 0,
            pim: app.pim,
            credits: app.credits,
            goals: 0,
            assists: 0,
            mates: [],
          }),
        });
  };
  const upper = [0, 1, 2, 3, 4, 5];
  const lower = [6, 7, 8, 9, 10, 11];
  for (let r = 0; r < UPPER_ROUNDS; r++)
    for (const [a, b] of pairingsOf(upper, r)) play(a, b, r, `u${r}`);
  // Cross games: established lower teams meet upper teams in turn, before the new season starts.
  for (let c = 0; c < CROSS_GAMES; c++)
    for (let e = 0; e < ESTABLISHED; e++)
      play(g(lower, e), g(upper, (c + 2 * e) % LADDER), -1, `x${c}${e}`);
  for (let r = 0; r < LOWER_ROUNDS; r++)
    for (const [a, b] of pairingsOf(lower, r)) play(a, b, r, `l${r}`);
  return { rows, games, skaters, byTeam };
}

type BorrowVariant = { name: string; mode: "team" | "division" | "design" };
const BORROW_VARIANTS: BorrowVariant[] = [
  { name: "team only", mode: "team" },
  { name: "division", mode: "division" },
  { name: "design", mode: "design" },
];

function borrowMetrics(seed: number, lowerSd: number, out: Metrics): void {
  const world = ladderWorld(seed + 1, lowerSd);
  const mean0 = (xs: readonly number[]) => (xs.length ? mean(xs) : 0);
  const lowerDivision = (t: number) => t >= LADDER;
  const own = world.rows.filter((r) => r.round >= 0 && lowerDivision(r.team));
  const newTeams = new Set([8, 9, 10, 11]);
  const people = [...world.skaters.values()].filter((s) => {
    const t = Number(s.id.slice(1, 3));
    return newTeams.has(t);
  });
  const targetOf = (id: string) =>
    own.filter((r) => r.id === id && r.round >= 12).map((r) => r.y);
  const trueCentre: Record<Role, number> = {
    F: mean0(own.filter((r) => r.role === "F" && r.round < 12).map((r) => r.y)),
    D: mean0(own.filter((r) => r.role === "D" && r.round < 12).map((r) => r.y)),
  };
  const upperRows = world.rows.filter((r) => r.team < LADDER && r.round >= 0);
  for (const n of [0, 4, 8, 12]) {
    const divRows = own.filter((r) => r.round < n);
    const wOf = (round: number) => ageWeight((n - 1 - round) * DAY);
    const wTotal = sum(divRows.map((r) => wOf(r.round)));
    out.set(`bw.w|${lowerSd}|${n}`, wTotal);
    // The borrowing the real functions give: our own division first, the one above it weighed by how little we have.
    const ownLines = linesOf(divRows);
    const pooled = sum(ownLines.map((l) => l.games));
    const lam = borrowWeight(1, pooled);
    const priors = {
      team: NO_PRIOR,
      division: priorOf(ownLines),
      design: priorOf([...ownLines, ...linesOf(upperRows, lam)]),
    };
    if (n > 0) out.set(`bw.lam|${lowerSd}|${n}`, lam);
    for (const role of ["F", "D"] as const) {
      out.set(
        `bw.engine|${lowerSd}|${n}|${role}`,
        Math.abs(BASELINE_PRIOR[role] - trueCentre[role]),
      );
      if (n === 0 || n === 4)
        out.set(
          `bw.centre|${lowerSd}|${n}|design|${role}`,
          Math.abs(
            (priors.design.baseline ?? BASELINE_PRIOR)[role] - trueCentre[role],
          ),
        );
    }
    if (n === 0) continue;
    for (const v of BORROW_VARIANTS) {
      const prior = priors[v.mode];
      const centre = prior.baseline ?? BASELINE_PRIOR;
      const estimates = new Map<string, number>();
      for (const s of people) {
        const role = s.pos;
        const team = Number(s.id.slice(1, 3));
        const mine = divRows.filter((r) => r.id === s.id && r.role === role);
        const nEff = sum(mine.map((r) => wOf(r.round)));
        if (nEff <= 0) continue;
        // The team's own centre for the role, pulled toward the prior's, as rateTeam does.
        let sw = 0;
        let swy = 0;
        for (const r of divRows)
          if (r.team === team && r.role === role) {
            sw += wOf(r.round);
            swy += wOf(r.round) * r.y;
          }
        const mu0 =
          (swy + BASELINE_WEIGHT * centre[role]) / (sw + BASELINE_WEIGHT);
        const rated = rateRoleNow(
          role,
          mu0,
          mine.map((r) => ({ w: wOf(r.round), y: r.y })),
        );
        estimates.set(s.id, rated.mu);
      }
      const byRole = {
        F: { mu: [] as number[], skill: [] as number[] },
        D: { mu: [] as number[], skill: [] as number[] },
      };
      const err: number[] = [];
      for (const s of people) {
        const m = estimates.get(s.id);
        if (m === undefined) continue;
        byRole[s.pos].mu.push(m);
        byRole[s.pos].skill.push(s.skill);
        const later = targetOf(s.id);
        if (later.length > 0) err.push((m - mean(later)) ** 2);
      }
      // Rank correlation inside each role (the generator's skill does not depend on role), weighted by size.
      const nF = byRole.F.mu.length;
      const nD = byRole.D.mu.length;
      out.set(
        `bw.rho|${lowerSd}|${n}|${v.name}`,
        (nF * spearman(byRole.F.mu, byRole.F.skill) +
          nD * spearman(byRole.D.mu, byRole.D.skill)) /
          Math.max(1, nF + nD),
      );
      out.set(`bw.mse|${lowerSd}|${n}|${v.name}`, mean0(err));
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Calibration against the 10A row of design.md I.6: the first 11 rounds of the 8-team divisions, stored sheets
// only, one row per skater-game.
// ---------------------------------------------------------------------------------------------
const CAL_ROUNDS = 13; // 13 rounds at 85% sheets: about 11 sheets a team
function calibrationMetrics(w: World, out: Metrics): void {
  const per = new Map<string, { n: number; pts: number; y: number }>();
  let goals = 0;
  let assists = 0;
  let rows = 0;
  let sides = 0;
  for (const game of w.games) {
    if (!game.sheet || game.round >= CAL_ROUNDS || game.division >= 6) continue;
    sides += 2;
    for (const r of game.rows) {
      rows++;
      goals += r.g;
      assists += r.a1 + r.a2;
      const e = per.get(r.id) ?? { n: 0, pts: 0, y: 0 };
      e.n++;
      e.pts += r.g + r.a1 + r.a2;
      e.y += r.y;
      per.set(r.id, e);
    }
  }
  const all = [...per.values()];
  const pts = all.map((e) => e.pts).sort((a, b) => b - a);
  const top = Math.ceil(pts.length / 5);
  out.set("cal.ppsg", (goals + assists) / rows);
  out.set("cal.apg", assists / goals);
  out.set("cal.zero", all.filter((e) => e.pts === 0).length / all.length);
  out.set("cal.top5", sum(pts.slice(0, top)) / sum(pts));
  out.set("cal.perGame", rows / sides);
  out.set("cal.sd", sd(all.map((e) => e.pts / e.n)));
  out.set(
    "cal.median",
    [...all.map((e) => e.n)].sort((a, b) => a - b)[
      Math.floor(all.length / 2)
    ] as number,
  );
  out.set("cal.skaters", all.length);
  out.set("cal.y", sum(all.map((e) => e.y)) / rows);
  out.set("cal.ySd", sd(all.map((e) => e.y / e.n)));
  for (const pos of POSITIONS) {
    const mine = [...per.entries()].filter(
      ([id]) => (w.skaters.get(id) as Skater).pos === pos,
    );
    out.set(`cal.sd.${pos}`, sd(mine.map(([, e]) => e.pts / e.n)));
    out.set(
      `cal.mean.${pos}`,
      sum(mine.map(([, e]) => e.pts)) / sum(mine.map(([, e]) => e.n)),
    );
  }
  let dg = 0;
  let da = 0;
  for (const game of w.games) {
    if (!game.sheet || game.round >= CAL_ROUNDS || game.division >= 6) continue;
    for (const r of game.rows)
      if (r.role === "D") {
        dg += r.g;
        da += r.a1 + r.a2;
      }
  }
  out.set("cal.dGoals", dg / goals);
  out.set("cal.dAssists", da / assists);
}

// The league gives no position, so how much of the scoring defence take is an assumption: low, assumed, high.
const D_SHARES = [
  { name: "low", dGoal: 0.05, dAssist: 0.12 },
  { name: "assumed", dGoal: GEN.dGoal, dAssist: GEN.dAssist },
  { name: "high", dGoal: 0.25, dAssist: 0.55 },
] as const;
function defenceShareMetrics(seed: number, out: Metrics): void {
  const saved = { dGoal: GEN.dGoal, dAssist: GEN.dAssist };
  try {
    for (const v of D_SHARES) {
      GEN.dGoal = v.dGoal;
      GEN.dAssist = v.dAssist;
      const w = generateWorld(seed, "smartmatch");
      const scratch: Metrics = new Map();
      calibrationMetrics(w, scratch);
      ratingMetrics(w, scratch);
      for (const key of [
        "cal.dGoals",
        "cal.dAssists",
        "cal.sd.D",
        "r1.band.D.12",
        "r1.band.D.24",
        "r1.mu.D.12",
        "r1.mu.D.24",
        "r1.floor.D",
      ])
        out.set(`ds.${v.name}.${key}`, scratch.get(key) ?? Number.NaN);
      sweepK(w, `ds.${v.name}.`, ["D"]);
    }
  } finally {
    GEN.dGoal = saved.dGoal;
    GEN.dAssist = saved.dAssist;
  }
}

// ---------------------------------------------------------------------------------------------
// One seed, and the report
// ---------------------------------------------------------------------------------------------
function runSeed(seed: number): Metrics {
  const out: Metrics = new Map();
  POOL_SEED = seed;
  const sm = generateWorld(seed, "smartmatch");
  const smIx = indexOf(sm);
  calibrationMetrics(sm, out);
  ratingMetrics(sm, out);
  buildMeasures(sm, "sm", out);
  sweepK(sm);
  defenceShareMetrics(seed, out);
  sweepLambda(sm, out);
  sweepEpsilon(sm, out);
  positionMetrics(sm, smIx, out);
  divisionMetrics(sm, smIx, out);
  const tr = generateWorld(seed, "traditional");
  buildMeasures(tr, "tr", out);
  bottomLine(tr, out);
  const mixed = generateWorld(seed, "mixed");
  matchupMetrics(mixed, indexOf(mixed), out);
  for (const lowerSd of [1, 1.25]) borrowMetrics(seed, lowerSd, out);
  return out;
}

// SIM_SEEDS runs fewer seeds while developing; the report uses all five.
const SEEDS = Array.from(
  { length: Number(process.env.SIM_SEEDS ?? SEED_COUNT) },
  (_, i) => BASE_SEED + 7919 * i,
);

function report(per: readonly Metrics[]): string {
  const num = (k: string) => per.map((m) => m.get(k) ?? Number.NaN);
  const pm = (v: readonly number[], f: (x: number) => string) => {
    const ok = v.filter(Number.isFinite);
    return ok.length === 0 ? "n/a" : `${f(mean(ok))} ± ${f(sd(ok))}`;
  };
  const d1 = (x: number) => x.toFixed(1);
  const d2 = (x: number) => x.toFixed(2);
  const d3 = (x: number) => x.toFixed(3);
  const pc = (x: number) => `${(100 * x).toFixed(1)}%`;
  const pp = (x: number) => `${(100 * x).toFixed(1)}`;
  const k = (key: string, f: (x: number) => string = d2) => pm(num(key), f);
  const table = (title: string, head: string[], rows: string[][]) =>
    `\n### ${title}\n\n| ${head.join(" | ")} |\n|${head.map(() => "---").join("|")}|\n${rows
      .map((r) => `| ${r.join(" | ")} |`)
      .join("\n")}\n`;
  const derived = (fn: (m: Metrics) => number) => per.map(fn);
  const lines: string[] = [];

  lines.push(
    table(
      "0. Calibration to the 10A row of design.md I.6 (13 rounds of the 8-team divisions, stored sheets, about 11 per team)",
      ["statistic", "10A", "simulated"],
      [
        ["points per skater-game", "0.379", k("cal.ppsg", d3)],
        ["assists per goal", "0.79", k("cal.apg", d2)],
        ["skaters with no point", "30%", k("cal.zero", pc)],
        ["top fifth's share of points", "62%", k("cal.top5", pc)],
        ["skaters per team-game", "13.7", k("cal.perGame", d1)],
        ["between-player sd of points per game", "0.41", k("cal.sd", d2)],
        ["median games played", "8", k("cal.median", d1)],
        ["game score per skater-game", "about 0.27", k("cal.y", d3)],
        [
          "between-player sd, forwards / defence (assumed split; the league gives no position)",
          "none",
          `${k("cal.sd.F", d2)} / ${k("cal.sd.D", d2)}`,
        ],
        [
          "points per skater-game, forwards / defence",
          "none",
          `${k("cal.mean.F", d3)} / ${k("cal.mean.D", d3)}`,
        ],
        [
          "defence share of goals / of assists (assumed 15 to 20% / 30 to 35%)",
          "none",
          `${k("cal.dGoals", pc)} / ${k("cal.dAssists", pc)}`,
        ],
        [
          `level width used, F / D (half the role sd); sd of game score per game`,
          `${LEVEL_WIDTH.F} / ${LEVEL_WIDTH.D}`,
          k("cal.ySd", d3),
        ],
      ],
    ),
  );
  lines.push(
    table(
      "1a. Band against skill (Spearman, linked skaters, mean of 50 teams)",
      ["measure", "F, 12 games", "F, 24 games", "D, 12 games", "D, 24 games"],
      [
        [
          "band",
          ...["F.12", "F.24", "D.12", "D.24"].map((s) => k(`r1.band.${s}`)),
        ],
        [
          "mu (before banding)",
          ...["F.12", "F.24", "D.12", "D.24"].map((s) => k(`r1.mu.${s}`)),
        ],
      ],
    ),
    table(
      "1b. Movement and the band edges (SmartMatch world)",
      ["measure", "value"],
      [
        ["largest single-game move of mu (points per game)", k("r1.maxMu", d3)],
        ["largest single-game move of band", k("r1.maxBand", d2)],
        ["updates that moved a band by 2 or more", k("r1.bigShare", pc)],
        [
          "share at the floor band (-2), F / D, 24 games",
          `${k("r1.floor.F", pc)} / ${k("r1.floor.D", pc)}`,
        ],
        [
          "share at the top band (+2), F / D, 24 games",
          `${k("r1.ceiling.F", pc)} / ${k("r1.ceiling.D", pc)}`,
        ],
      ],
    ),
    table(
      "1c. The lines (rounds 12 to 23, true skill)",
      ["measure", "SmartMatch", "Traditional"],
      [
        [
          "line-skill spread against random, F (1 = random)",
          k("sm.spread.F"),
          k("tr.spread.F"),
        ],
        [
          "line-skill spread against random, D",
          k("sm.spread.D"),
          k("tr.spread.D"),
        ],
        ["two-strong hit rate, F", k("sm.hit.F", pc), k("tr.hit.F", pc)],
        [
          "two-strong hit rate, F, random lines",
          k("sm.hitRandom.F", pc),
          k("tr.hitRandom.F", pc),
        ],
        [
          "strong-in-each-pair hit rate, D",
          k("sm.hit.D", pc),
          k("tr.hit.D", pc),
        ],
        [
          "strong-in-each-pair hit rate, D, random pairs",
          k("sm.hitRandom.D", pc),
          k("tr.hitRandom.D", pc),
        ],
        [
          "line 1 minus line 4 (SD), games with 4 lines",
          k("sm.line1v4"),
          k("tr.line1v4"),
        ],
        [
          "games with 4 lines (of 600 per world)",
          k("sm.line1v4.n", (x) => x.toFixed(0)),
          k("tr.line1v4.n", (x) => x.toFixed(0)),
        ],
        [
          "line 1 minus last line (SD), 3 or more lines",
          k("sm.line1vLast"),
          k("tr.line1vLast"),
        ],
        [
          "forward groups settled by the key",
          k("sm.ties.F", pc),
          k("tr.ties.F", pc),
        ],
        [
          "defence groups settled by the key",
          k("sm.ties.D", pc),
          k("tr.ties.D", pc),
        ],
      ],
    ),
    table(
      "1d. Rank error of Traditional players by line, percentile points (estimated minus true)",
      [
        "group",
        "players",
        "signed, beta 0.3",
        "signed, beta 0",
        "absolute, beta 0.3",
        "absolute, beta 0",
      ],
      ["bottom", "top", "all"].map((grp) => [
        grp === "bottom"
          ? "bottom line half the games"
          : grp === "top"
            ? "line 1 half the games"
            : "all forwards",
        k(`bl.${grp}.n`, (x) => x.toFixed(0)),
        k(`bl.${grp}.signed.b3`, (x) => pp(x)),
        k(`bl.${grp}.signed.b0`, (x) => pp(x)),
        k(`bl.${grp}.abs.b3`, (x) => pp(x)),
        k(`bl.${grp}.abs.b0`, (x) => pp(x)),
      ]),
    ),
  );

  // Calibration. One mean per seed, in the same seed order for every value; paired t test over the seeds.
  const pooled = (key: string) =>
    [...(POOL.get(key) ?? new Map<number, number[]>())]
      .sort((x, y) => x[0] - y[0])
      .map(([, list]) => mean(list));
  const T975 = [Number.POSITIVE_INFINITY, 12.71, 4.3, 3.18, 2.78, 2.57, 2.45];
  const compare = (
    family: string,
    values: readonly number[],
    best: "min" | "max",
    design: number,
  ) => {
    const means = values.map((v) => mean(pooled(`${family}|${v}`)));
    const bestIdx = means.indexOf(
      best === "min" ? Math.min(...means) : Math.max(...means),
    );
    const bestValue = g(values, bestIdx);
    const a = pooled(`${family}|${design}`);
    const b = pooled(`${family}|${bestValue}`);
    const diff = a.map((x, i) => x - g(b, i));
    const se = diff.length > 1 ? sd(diff) / Math.sqrt(diff.length) : Number.NaN;
    const crit = T975[Math.min(diff.length - 1, T975.length - 1)] ?? 2.45;
    const within = bestValue === design || Math.abs(mean(diff)) < crit * se;
    return { means, bestValue, within, diff: mean(diff), se };
  };
  for (const [pos, design] of [
    ["D", DESIGN.k],
    ["F", DESIGN.kF],
  ] as const) {
    const mse = compare(`k${pos}.mse`, K_VALUES, "min", design);
    const rho = compare(`k${pos}.rho`, K_VALUES, "max", design);
    lines.push(
      table(
        `2a. k_${pos} (design ${design}): error predicting later points per game, and band rank correlation`,
        ["k", "squared error", "Spearman of band"],
        K_VALUES.map((v, i) => [
          String(v) + (v === design ? " (design)" : ""),
          d3(g(mse.means, i)),
          d3(mean(pooled(`k${pos}.rho|${v}`))),
        ]),
      ),
      `\nBest k_${pos} by error: ${mse.bestValue}. Design minus best: ${d3(mse.diff)} ± ${d3(mse.se)} (within noise, paired t over seeds: ${mse.within ? "yes" : "no"}). Best by rank correlation: ${rho.bestValue}; design minus best ${d3(rho.diff)} ± ${d3(rho.se)} (within noise: ${rho.within ? "yes" : "no"}).\n`,
    );
  }
  lines.push(
    table(
      "2d. How much the defence's share of scoring matters (assumed; the league gives no position). k_D by error and by rank, same widths",
      [
        "defence share of goals / assists",
        "defence sd",
        "D band, 12 / 24 games",
        "D mu (before banding), 12 / 24 games",
        "floor band, 24 games",
        "best k_D by error",
        "best k_D by rank (design 6 minus best)",
      ],
      D_SHARES.map((v) => {
        const mse = compare(`ds.${v.name}.kD.mse`, K_VALUES, "min", DESIGN.k);
        const rho = compare(`ds.${v.name}.kD.rho`, K_VALUES, "max", DESIGN.k);
        return [
          `${v.name}: ${k(`ds.${v.name}.cal.dGoals`, pc)} / ${k(`ds.${v.name}.cal.dAssists`, pc)}`,
          k(`ds.${v.name}.cal.sd.D`, d2),
          `${k(`ds.${v.name}.r1.band.D.12`)} / ${k(`ds.${v.name}.r1.band.D.24`)}`,
          `${k(`ds.${v.name}.r1.mu.D.12`)} / ${k(`ds.${v.name}.r1.mu.D.24`)}`,
          k(`ds.${v.name}.r1.floor.D`, pc),
          String(mse.bestValue),
          `${rho.bestValue} (${d3(rho.diff)} ± ${d3(rho.se)}, ${rho.within ? "within noise" : "not within noise"})`,
        ];
      }),
    ),
  );
  const lamB = compare("lam.b", LAMBDAS, "min", DESIGN.lambda);
  lines.push(
    table(
      "2b. lambda_Q (design 0.10): balance cost against pair familiarity kept",
      [
        "lambda",
        "F spread vs random",
        "D spread vs random",
        "F hit rate",
        "pair score kept per build",
      ],
      LAMBDAS.map((v) => [
        String(v) + (v === DESIGN.lambda ? " (design)" : ""),
        k(`lam.spread.F|${v}`, d3),
        k(`lam.spread.D|${v}`, d3),
        k(`lam.hit.F|${v}`, pc),
        k(`lam.q|${v}`),
      ]),
    ),
    `\nLowest forward spread at lambda ${lamB.bestValue}. Design minus that: ${d3(lamB.diff)} ± ${d3(lamB.se)} per build (within noise: ${lamB.within ? "yes" : "no"}).\n`,
  );
  const epsB = compare("eps.b", EPSILONS, "min", DESIGN.eps);
  const epsM = compare("eps.m", EPSILONS, "min", DESIGN.eps);
  lines.push(
    table(
      "2c. epsilon (design 0.05): balance cost against label moves (forwards)",
      ["epsilon", "F spread vs random", "label moves per build", "F hit rate"],
      EPSILONS.map((v) => [
        String(v) + (v === DESIGN.eps ? " (design)" : ""),
        k(`eps.spread|${v}`, d3),
        k(`eps.moved|${v}`),
        k(`eps.hit|${v}`, pc),
      ]),
    ),
    `\nLowest spread at epsilon ${epsB.bestValue}; design minus that ${d3(epsB.diff)} ± ${d3(epsB.se)} (within noise: ${epsB.within ? "yes" : "no"}). Fewest moves at epsilon ${epsM.bestValue}; design minus that ${d3(epsM.diff)} ± ${d3(epsM.se)}. Prototype enumerator agrees with the engine (inside its choice window): ${k("eps.parity", pc)}; same units: ${k("eps.identical", pc)} of ${k("eps.sets", (x) => x.toFixed(0))} forward groups.\n`,
  );

  // Division data
  const divRows: string[][] = [];
  for (const pos of POSITIONS)
    for (const n of [12, 24])
      divRows.push([
        `${pos}, ${n} games`,
        k(`div.rho|today|${pos}|${n}`, d3),
        k(`div.rho|A|${pos}|${n}`, d3),
        k(`div.rho|B|${pos}|${n}`, d3),
      ]);
  lines.push(
    table(
      "3a. Band against skill with a division baseline (Spearman, 48 teams in 8-team divisions)",
      ["role, games", "team only (today)", "stage A", "stage B"],
      divRows,
    ),
  );
  const carryRows: string[][] = [];
  for (const pos of POSITIONS)
    for (const m of [0, 3, 6])
      carryRows.push([
        `${pos}, ${m} new games`,
        m === 0 ? "none" : k(`carry.rho|today|${pos}|${m}`, d3),
        k(`carry.rho|A|${pos}|${m}`, d3),
        k(`carry.rho|B|${pos}|${m}`, d3),
        `${k(`carry.rows|A|${pos}|${m}`, (x) => x.toFixed(1))} / ${k(`carry.rows|B|${pos}|${m}`, (x) => x.toFixed(1))}`,
      ]);
  lines.push(
    table(
      "3b. A player who changes team: rank correlation of the rating with skill (all arrivals)",
      [
        "role, new games",
        "new rows only (today)",
        "carry-over, stage A",
        "carry-over, stage B",
        "rows carried (A / B)",
      ],
      carryRows,
    ),
  );

  // Forward or defence
  lines.push(
    table(
      "4. Forward or defence from the stat profile, unlinked skaters",
      [
        "games played",
        "skaters",
        "P(F) rule",
        "always forward",
        "outside [0.4, 0.8]",
        "right there",
      ],
      ["3-5", "6-9", "10-14", "15-24", "all"].map((b) => [
        b,
        k(`pf.n|${b}`, (x) => x.toFixed(0)),
        k(`pf.acc|${b}`, pc),
        k(`pf.fwd|${b}`, pc),
        k(`pf.outShare|${b}`, pc),
        k(`pf.outAcc|${b}`, pc),
      ]),
    ),
  );

  // Matchup
  const armLabel = (a: string) =>
    a === "today"
      ? "today"
      : a === "order"
        ? "order only"
        : a === "c0"
          ? "c 0 (set continuity)"
          : `bent, c ${a.slice(1)}`;
  const tune: string[] = [];
  lines.push(
    table(
      "5a. Gate-open share, and share of games with equal line counts",
      ["stage A", "stage B", "lines equal in count"],
      [[k("m5.open|A", pc), k("m5.open|B", pc), k("m5.same", pc)]],
    ),
    table(
      "5a2. Gate-open share by the opponent's true lines (SmartMatch teams only; flat = near-equal lines, stacked = Traditional)",
      ["stage", "flat opponent", "stacked opponent"],
      (["A", "B"] as const).map((s) => [
        s,
        k(`m5.gate|${s}|flat`, pc),
        k(`m5.gate|${s}|stacked`, pc),
      ]),
    ),
  );
  for (const stage of ["A", "B", "T"] as const)
    for (const scen of ["stacked", "flat", "random"] as const) {
      for (const sub of ["open", "all"] as const) {
        const key = (arm: string) => `${stage}|${scen}|${sub}|${arm}`;
        const red = (arm: string, rho: number) =>
          derived(
            (m) =>
              1 -
              (m.get(`m5.mm|${key(arm)}|${rho}`) ?? Number.NaN) /
                (m.get(`m5.mm|${key("today")}|${rho}`) ?? Number.NaN),
          );
        const dhit = (arm: string) =>
          derived(
            (m) =>
              (m.get(`m5.hit|${key(arm)}`) ?? Number.NaN) -
              (m.get(`m5.hit|${key("today")}`) ?? Number.NaN),
          );
        const dgd = (arm: string) =>
          derived(
            (m) =>
              (m.get(`m5.gd|${key(arm)}|0.5`) ?? Number.NaN) -
              (m.get(`m5.gd|${key("today")}|0.5`) ?? Number.NaN),
          );
        const n = num(`m5.n|${key("today")}`);
        if (!n.some((x) => x > 0)) continue;
        lines.push(
          table(
            `5b. Stage ${stage === "T" ? "T (true lines, as the opponent's own bands)" : stage}, opponent ${scen}, ${sub === "open" ? "games with a profile" : "all games"} (n ${pm(n, (x) => x.toFixed(0))})`,
            [
              "arm",
              "mismatch, rho 0.3",
              "mismatch, rho 0.5",
              "mismatch, rho 0.7",
              "less mismatch at 0.3",
              "at 0.5",
              "at 0.7",
              "hit rate (points vs today)",
              "goal difference per game vs today (formula; goals do not depend on the opponent)",
              "shape effect at 0.5 (arm minus c 0)",
            ],
            ARM_NAMES.map((a) => [
              armLabel(a),
              ...RHOS.map((rh) => k(`m5.mm|${key(a)}|${rh}`, d3)),
              ...(a === "today"
                ? [
                    "-",
                    "-",
                    "-",
                    `${k(`m5.hit|${key(a)}`, pc)}`,
                    `${k(`m5.gd|${key(a)}|0.5`, d3)}`,
                    "-",
                  ]
                : [
                    ...RHOS.map((rh) => pm(red(a, rh), pc)),
                    pm(dhit(a), (x) => `${(100 * x).toFixed(1)}`),
                    pm(dgd(a), d3),
                    a.startsWith("c") && a !== "c0"
                      ? pm(
                          derived((m) => {
                            const f = (arm: string) =>
                              1 -
                              (m.get(`m5.mm|${key(arm)}|0.5`) ?? Number.NaN) /
                                (m.get(`m5.mm|${key("today")}|0.5`) ??
                                  Number.NaN);
                            return f(a) - f("c0");
                          }),
                          pc,
                        )
                      : "-",
                  ]),
            ]),
          ),
        );
        if (sub === "open" && stage !== "A") {
          const gain = (a: string, rh: number) =>
            mean(red(a, rh).filter(Number.isFinite));
          for (const a of ["order", "c0", ...CS.map((c) => `c${c}`)]) {
            const dh = mean(dhit(a).filter(Number.isFinite));
            const shape = a.startsWith("c") && a !== "c0";
            tune.push(
              `| ${stage} | ${scen} | ${armLabel(a)} | ${RHOS.map((rh) => pc(gain(a, rh))).join(" | ")} | ${shape ? pc(gain(a, 0.5) - gain("c0", 0.5)) : "-"} | ${(100 * dh).toFixed(1)} | ${dh < -0.01 ? "WORSE by more than 1 point" : "ok"} |`,
            );
          }
        }
      }
    }
  lines.push(
    `\n### 5c. Tuning: less mismatch by true rho, and the two-strong hit rate change (games with a profile; builder rho 0.5)\n\n| stage | opponent | arm | rho 0.3 | rho 0.5 | rho 0.7 | shape effect at 0.5 (arm minus c 0) | hit rate points | hit rate |\n|---|---|---|---|---|---|---|---|---|\n${tune.join("\n")}\n`,
  );

  // Borrowing from other divisions (design.md I.5, revised in I.6)
  const bwNames = BORROW_VARIANTS.map((v) => v.name);
  for (const sd of [1, 1.25]) {
    lines.push(
      table(
        `6a. Borrowing, new teams in a lower division with between-player spread ${sd} (upper 1.0): level accuracy of the four new teams' players, rank correlation then error`,
        [
          "games",
          "weighted skater-games",
          "weight on borrowed (design)",
          ...bwNames.map((v) => `rho ${v}`),
          ...bwNames.map((v) => `error ${v}`),
        ],
        [4, 8, 12].map((n) => [
          String(n),
          k(`bw.w|${sd}|${n}`, (x) => x.toFixed(0)),
          k(`bw.lam|${sd}|${n}`, d2),
          ...bwNames.map((v) => k(`bw.rho|${sd}|${n}|${v}`, d3)),
          ...bwNames.map((v) => k(`bw.mse|${sd}|${n}|${v}`, d3)),
        ]),
      ),
    );
  }
  lines.push(
    table(
      "6b. Centre error (points scale, absolute) before the new teams have played",
      ["games", "role", "engine prior", "borrowed (prior.ts)"],
      [0, 4].flatMap((n) =>
        (["F", "D"] as const).map((role) => [
          String(n),
          role,
          k(`bw.engine|1|${n}|${role}`, d3),
          k(`bw.centre|1|${n}|design|${role}`, d3),
        ]),
      ),
    ),
  );
  return lines.join("");
}

// ---------------------------------------------------------------------------------------------
// Ablation (SIM_ABLATE=n seeds): each P7b-1 component alone and together, through the real functions. Only inputs
// differ: no prior (A), the division average (B), carried records added to B (C). Nothing in prior.ts or rating.ts is
// switched or changed.
// ---------------------------------------------------------------------------------------------
const ARMS = ["A", "B", "C"] as const;

/** The band a player truly belongs in: his skill against his team's average, in half sds of the world's skill. */
const truthBand = (skill: number, teamMean: number, skillSd: number) =>
  clamp(Math.round((2 * (skill - teamMean)) / skillSd), BAND_MIN, BAND_MAX);

function ablationMetrics(seed: number, out: Metrics): void {
  POOL_SEED = seed;
  // 3a: the band against skill, 48 teams. Carried records do not exist there, so C equals B.
  const w = generateWorld(seed, "smartmatch");
  const ix = indexOf(w);
  const rhos = new Map<string, number[]>();
  const hitsOf = new Map<string, number[]>();
  for (const team of w.teams.slice(0, FULL_DIVISION_TEAMS))
    for (const n of [12, 24])
      for (const pos of POSITIONS) {
        const list = team.skaters.filter((x) => x.linked && x.pos === pos);
        if (list.length < 4) continue;
        const truth = list.map((x) => x.skill);
        const rows = scopeGames(w, ix, team, n, "B").flatMap((x) => x.rows);
        const evidence = team.evidence.filter((e) => e.day <= (n - 1) * DAY);
        const prior = priorOf(linesOf(rows));
        const priors = { A: NO_PRIOR, B: prior, C: prior };
        for (const arm of ARMS) {
          const rated = rateTeam(evidence, (n - 1) * DAY, priors[arm]);
          const by = new Map(
            rated.people
              .filter((q) => q.role === pos)
              .map((q) => [q.personId, q.level.band] as const),
          );
          const teamMean = mean(list.map((x) => x.skill));
          const right = list.filter(
            (x) => (by.get(x.id) ?? 0) === truthBand(x.skill, teamMean, 1),
          ).length;
          const hkey = `abl.3ab|${arm}|${pos}|${n}`;
          hitsOf.set(hkey, [...(hitsOf.get(hkey) ?? []), right / list.length]);
          const key = `abl.3a|${arm}|${pos}|${n}`;
          const acc = rhos.get(key) ?? [];
          acc.push(
            spearman(
              list.map((x) => by.get(x.id) ?? 0),
              truth,
            ),
          );
          rhos.set(key, acc);
        }
      }
  for (const [k, v] of rhos) out.set(k, mean(v));
  for (const [k, v] of hitsOf) out.set(k, mean(v));

  // 3b: a player who changes team.
  const ROUND = 12;
  const base = priorOf(
    linesOf(w.games.flatMap((x) => (x.round < ROUND ? x.rows : []))),
  ).baseline ?? { ...BASELINE_PRIOR };
  const pick = rngFor(w.seed, "arrive");
  const acc2 = new Map<string, { mu: number[]; skill: number[] }>();
  for (const team of w.teams.slice(0, FULL_DIVISION_TEAMS))
    for (const x of team.skaters) {
      const rows = ix.bySkater.get(x.id) ?? [];
      const fresh = rows.filter((r) => r.round >= ROUND);
      if (fresh.length < 6) continue;
      pick(); // keep the draw sequence of the main run
      const old = rows.filter((r) => r.round < ROUND);
      for (const m of [0, 3]) {
        const now = m === 0 ? ROUND : g(fresh, m - 1).round + 1;
        const games = fresh.slice(0, m).map((r) => ({
          w: ageWeight((now - r.round) * DAY),
          y: r.y,
        }));
        const [line] = linesOf(old);
        const carried = line ? carriedGame(line, 0, 0) : null;
        for (const arm of ARMS) {
          const centre = arm === "A" ? BASELINE_PRIOR : base;
          const use = arm === "C" ? carried : null;
          const mu = rateRoleNow(
            x.pos,
            centre[x.pos],
            use ? [...games, use] : games,
          ).mu;
          const key = `abl.3b|${arm}|${x.pos}|${m}`;
          const a = acc2.get(key) ?? { mu: [], skill: [] };
          a.mu.push(mu);
          a.skill.push(x.skill);
          acc2.set(key, a);
        }
      }
    }
  for (const [k, a] of acc2) out.set(k, spearman(a.mu, a.skill));

  // 6a: new teams in a lower division at 8 games. Borrowing from the division above is part of the division average
  // (B), "B0" is the own division alone; there are no carried records here, so C equals B.
  for (const lowerSd of [1, 1.25]) {
    const world = ladderWorld(seed + 1, lowerSd);
    const own = world.rows.filter((r) => r.round >= 0 && r.team >= LADDER);
    const upper = world.rows.filter((r) => r.team < LADDER && r.round >= 0);
    const people = [...world.skaters.values()].filter((x) =>
      [8, 9, 10, 11].includes(Number(x.id.slice(1, 3))),
    );
    const n = 8;
    const divRows = own.filter((r) => r.round < n);
    const wOf = (round: number) => ageWeight((n - 1 - round) * DAY);
    const ownLines = linesOf(divRows);
    const lam = borrowWeight(1, sum(ownLines.map((l) => l.games)));
    const full = priorOf([...ownLines, ...linesOf(upper, lam)]);
    const alone = priorOf(ownLines);
    const priors: Record<string, Prior> = {
      A: NO_PRIOR,
      B0: alone,
      B: full,
      C: full,
    };
    for (const [arm, prior] of Object.entries(priors)) {
      const centre = prior.baseline ?? BASELINE_PRIOR;
      const byRole = {
        F: { mu: [] as number[], skill: [] as number[] },
        D: { mu: [] as number[], skill: [] as number[] },
      };
      // Within each team and role: the order of the rating, and the band its stored value gives against the true band.
      const within = new Map<string, { mu: number[]; skill: number[] }>();
      const placed: { key: string; band: number; skill: number }[] = [];
      for (const x of people) {
        const role = x.pos;
        const team = Number(x.id.slice(1, 3));
        const mine = divRows.filter((r) => r.id === x.id && r.role === role);
        if (sum(mine.map((r) => wOf(r.round))) <= 0) continue;
        let sw = 0;
        let swy = 0;
        for (const r of divRows)
          if (r.team === team && r.role === role) {
            sw += wOf(r.round);
            swy += wOf(r.round) * r.y;
          }
        const mu0 =
          (swy + BASELINE_WEIGHT * centre[role]) / (sw + BASELINE_WEIGHT);
        const rated = rateRoleNow(
          role,
          mu0,
          mine.map((r) => ({ w: wOf(r.round), y: r.y })),
        );
        byRole[role].mu.push(rated.mu);
        byRole[role].skill.push(x.skill);
        const key = `${team}|${role}`;
        const cell = within.get(key) ?? { mu: [], skill: [] };
        cell.mu.push(rated.mu);
        cell.skill.push(x.skill);
        within.set(key, cell);
        placed.push({
          key,
          skill: x.skill,
          band: clamp(
            Math.round((rated.mu - mu0) / LEVEL_WIDTH[role]),
            BAND_MIN,
            BAND_MAX,
          ),
        });
      }
      const cells = [...within.values()].filter((c) => c.mu.length >= 4);
      out.set(
        `abl.6aw|${arm}|${lowerSd}`,
        mean(cells.map((c) => spearman(c.mu, c.skill))),
      );
      const hits = placed.filter((q) => {
        const c = within.get(q.key) as { skill: number[] };
        return q.band === truthBand(q.skill, mean(c.skill), lowerSd);
      }).length;
      out.set(`abl.6ab|${arm}|${lowerSd}`, hits / Math.max(1, placed.length));
      const nF = byRole.F.mu.length;
      const nD = byRole.D.mu.length;
      out.set(
        `abl.6a|${arm}|${lowerSd}`,
        (nF * spearman(byRole.F.mu, byRole.F.skill) +
          nD * spearman(byRole.D.mu, byRole.D.skill)) /
          Math.max(1, nF + nD),
      );
    }
  }
}

function ablationReport(per: readonly Metrics[]): string {
  const f = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "none");
  const one = (key: string) => per.map((m) => m.get(key) ?? Number.NaN);
  const row = (
    label: string,
    keyOf: (arm: string) => string,
    arms: readonly string[],
  ) => {
    const a = one(keyOf("A"));
    const cells = arms.map((arm) => {
      const v = one(keyOf(arm));
      const d = v.map((x, i) => x - (a[i] ?? Number.NaN));
      const ok = d.filter(Number.isFinite);
      const level = v.filter(Number.isFinite);
      if (!level.length) return "none";
      if (arm === "A" || !ok.length) return f(mean(level));
      const wins = ok.filter((x) => x > 0).length;
      return `${f(mean(level))} (diff ${mean(ok) >= 0 ? "+" : ""}${f(mean(ok))} ± ${f(sd(ok))}, ${wins}/${ok.length} up)`;
    });
    return `| ${label} | ${cells.join(" | ")} |\n`;
  };
  const head = (arms: readonly string[]) =>
    `| measure | ${arms.join(" | ")} |\n|${"---|".repeat(arms.length + 1)}\n`;
  let text = `Ablation over ${per.length} seeds. Each cell: mean rank correlation, then the per-seed difference from arm A as mean ± sd across seeds, and in how many seeds the arm beat A. Arms: A team only; B A plus the division average (with borrowing); C B plus carried records. The spread factor was measured and is not shipped (p7b1-review.md).\n\n`;
  text +=
    "### Pooled across teams: 3a, 3b and 6a (C equals B in 3a and 6a, where carried records do not exist)\n\n";
  text += head(ARMS);
  for (const n of [12, 24])
    for (const pos of POSITIONS)
      text += row(
        `3a ${pos}, ${n} games`,
        (arm) => `abl.3a|${arm}|${pos}|${n}`,
        ARMS,
      );
  for (const m of [0, 3])
    for (const pos of POSITIONS)
      text += row(
        `3b ${pos}, ${m} new games`,
        (arm) => `abl.3b|${arm}|${pos}|${m}`,
        ARMS,
      );
  for (const sdv of [1, 1.25])
    text += row(
      `6a, 8 games, spread ${sdv}`,
      (arm) => `abl.6a|${arm}|${sdv}`,
      ARMS,
    );
  text +=
    "\n### Within one team (what the product orders)\n\n6a: rank correlation per team and role, averaged. Band accuracy: the share of players whose stored band (the rating against the team's average, over the factor, in the fixed level widths) equals the true band (his skill against the team's average, in half skill sds, limited to the band range). 3a rows are established teams at 12 and 24 games; 6a rows are the four new teams at 8 games. There is no lineup score for these arms: the lineup quality measures of the simulation come from games played with the engine, not from stored ratings, so they cannot be recomputed per arm without replaying the world; band accuracy is what is reported.\n\n";
  text += head(ARMS);
  for (const sdv of [1, 1.25])
    text += row(
      `6a within team, 8 games, spread ${sdv}`,
      (arm) => `abl.6aw|${arm}|${sdv}`,
      ARMS,
    );
  for (const sdv of [1, 1.25])
    text += row(
      `band accuracy, new teams, 8 games, spread ${sdv}`,
      (arm) => `abl.6ab|${arm}|${sdv}`,
      ARMS,
    );
  for (const n of [12, 24])
    for (const pos of POSITIONS)
      text += row(
        `band accuracy ${pos}, established, ${n} games`,
        (arm) => `abl.3ab|${arm}|${pos}|${n}`,
        ARMS,
      );
  text +=
    "\n### 6a with the own division alone (no borrowing from above), pooled\n\n";
  text += head(["A", "B0", "B"]);
  for (const sdv of [1, 1.25])
    text += row(`6a, 8 games, spread ${sdv}`, (arm) => `abl.6a|${arm}|${sdv}`, [
      "A",
      "B0",
      "B",
    ]);
  return text;
}

test("lineup ablation", {
  timeout: 3_600_000,
  skip: !process.env.SIM_ABLATE,
}, () => {
  POOL.clear();
  const count = Number(process.env.SIM_ABLATE);
  const seeds = Array.from({ length: count }, (_, i) => BASE_SEED + 7919 * i);
  const per = seeds.map((seed) => {
    const m: Metrics = new Map();
    ablationMetrics(seed, m);
    return m;
  });
  const text = ablationReport(per);
  process.stdout.write(`${text}\n`);
  const file = process.env.SIM_OUT;
  if (file) writeFileSync(file, text);
  expect(per.length).toBe(count);
});

test("lineup simulation", {
  timeout: 3_600_000,
  skip: !!process.env.SIM_ABLATE || !!process.env.SIM_LEAN,
}, () => {
  POOL.clear();
  if (process.env.SIM_CALIB) {
    // Calibration only: the 10A statistics of the generator, for hand tuning.
    const rows = SEEDS.map((seed) => {
      const m: Metrics = new Map();
      calibrationMetrics(generateWorld(seed, "smartmatch"), m);
      return [...m.entries()].map(([k, v]) => `${k}=${v.toFixed(3)}`).join(" ");
    });
    process.stdout.write(`${rows.join("\n")}\n`);
    return;
  }
  const per = SEEDS.map((seed) => runSeed(seed));
  const text = `Seeds ${SEEDS.join(", ")} (mean ± sd over ${SEED_COUNT} seeds).\n${report(per)}`;
  process.stdout.write(`${text}\n`);
  const file = process.env.SIM_OUT;
  if (file) writeFileSync(file, text);
  // The sim asserts only that it ran and produced finite numbers.
  const required = [...(per[0] ?? new Map<string, number>()).keys()].filter(
    (key) =>
      !key.startsWith("m5.") &&
      !key.endsWith("outAcc") &&
      !key.includes("line1v4"),
  );
  expect(required.length).toBeGreaterThan(50);
  for (const m of per)
    for (const key of required) expect(Number.isFinite(m.get(key))).toBe(true);
  expect(per.every((m) => Number.isFinite(m.get("m5.sets")))).toBe(true);
});

// ---------------------------------------------------------------------------------------------
// P7b-2 measurement (SIM_LEAN=<seeds>, SIM_GAMES=<rounds>, SIM_OUT=<file>): the lean from a stat line, and what the
// placement swap does to lineups. Prototype in ./lean.ts; src/ is untouched.
// ---------------------------------------------------------------------------------------------
const LEAN_SETTINGS: Record<string, LeanParams> = {
  "spec (0.8, 0.4, shrink 0.7)": SPEC_LEAN,
  "(0.85, 0.35)": { hi: 0.85, lo: 0.35, shrink: 0.7 },
  "(0.9, 0.3)": { hi: 0.9, lo: 0.3, shrink: 0.7 },
  "shrink 0.5": { ...SPEC_LEAN, shrink: 0.5 },
  "shrink 1.0": { ...SPEC_LEAN, shrink: 1.0 },
};
const LEAN_BINS: [string, number, number][] = [
  ["3-5", 3, 5],
  ["6-9", 6, 9],
  ["10-14", 10, 14],
  ["15-24", 15, 24],
  ["25+", 25, 1e9],
  ["10+", 10, 1e9],
  ["all", 3, 1e9],
];
const LEAN_CUT_STEP = 4;
const LEAN_FIRST = 10; // first round the placement is measured: GP >= 10 needs about this many

type Cum = { n: number[]; g: number[]; a: number[] };
/** Pool goals and assists per skater-game over the rows of rounds before r (every stored sheet, all skaters). */
function cumulative(w: World): Cum {
  const n = new Array<number>(GAMES + 1).fill(0);
  const gg = new Array<number>(GAMES + 1).fill(0);
  const aa = new Array<number>(GAMES + 1).fill(0);
  for (const game of w.games)
    for (const row of game.rows)
      for (let r = row.round + 1; r <= GAMES; r++) {
        n[r] = g(n, r) + 1;
        gg[r] = g(gg, r) + row.g;
        aa[r] = g(aa, r) + row.a1 + row.a2;
      }
  return { n, g: gg, a: aa };
}
const poolAt = (c: Cum, r: number): LeanPool => ({
  gbar: g(c.g, r) / Math.max(1, g(c.n, r)),
  abar: g(c.a, r) / Math.max(1, g(c.n, r)),
});
function lineBefore(rows: readonly Row[], r: number) {
  let gp = 0;
  let goals = 0;
  let assists = 0;
  for (const row of rows) {
    if (row.round >= r) break;
    gp++;
    goals += row.g;
    assists += row.a1 + row.a2;
  }
  return { gp, goals, assists };
}

/** Rates fitted on the true roles of the skaters of the teams with id parity `fit`, rows before round `cut`. */
const fitCache = new Map<string, LeanRates>();
function fittedRates(w: World, ix: Index, cut: number, fit: number): LeanRates {
  const key = `${w.seed}|${cut}|${fit}`;
  const hit = fitCache.get(key);
  if (hit) return hit;
  const acc = { F: { gp: 0, g: 0, a: 0 }, D: { gp: 0, g: 0, a: 0 } };
  for (const s of w.skaters.values()) {
    if (s.team % 2 !== fit) continue;
    const l = lineBefore(ix.bySkater.get(s.id) ?? [], cut);
    acc[s.pos].gp += l.gp;
    acc[s.pos].g += l.goals;
    acc[s.pos].a += l.assists;
  }
  const out = {
    gF: acc.F.g / Math.max(1, acc.F.gp),
    gD: acc.D.g / Math.max(1, acc.D.gp),
    aF: acc.F.a / Math.max(1, acc.F.gp),
    aD: acc.D.a / Math.max(1, acc.D.gp),
  };
  fitCache.set(key, out);
  return out;
}
const LEAN_ARMS = ["default", "fitted", "NB"] as const;

/** Items 1 and 2: accuracy of the rule and of the confident leans, by games played. */
function leanTables(w: World, ix: Index, cum: Cum, out: Metrics): void {
  const add = (k: string, v = 1) => out.set(k, (out.get(k) ?? 0) + v);
  for (let cut = LEAN_CUT_STEP; cut <= GAMES; cut += LEAN_CUT_STEP) {
    const pool = poolAt(cum, cut);
    for (const fit of [0, 1]) {
      const calib = calibrate(w, ix, cut, fit);
      const fitted = fittedRates(w, ix, cut, fit);
      for (const s of w.skaters.values()) {
        if (s.team % 2 === fit) continue;
        const rows = (ix.bySkater.get(s.id) ?? []).filter((r) => r.round < cut);
        const line = lineBefore(rows, cut);
        if (cut === 12 && line.gp >= 1) {
          add("share.played");
          if (line.gp >= 10) add("share.gp10");
        }
        for (const arm of LEAN_ARMS)
          for (const [name, params] of Object.entries(LEAN_SETTINGS)) {
            if (arm === "NB" && params.shrink !== SPEC_LEAN.shrink) continue;
            const p =
              arm === "NB"
                ? probF(
                    calib,
                    line.gp,
                    line.goals,
                    sum(rows.map((r) => r.a1)),
                    sum(rows.map((r) => r.a2)),
                  )
                : leanProbF(
                    line,
                    arm === "default" ? defaultRates(pool) : fitted,
                    params.shrink,
                  );
            const lean = leanOf(p, params);
            const right = (p >= 0.5 ? "F" : "D") === s.pos;
            for (const [bin, lo, hi] of LEAN_BINS) {
              if (line.gp < lo || line.gp > hi) continue;
              const k = `${arm}|${name}|${bin}|`;
              add(`${k}n`);
              add(`${k}fwd`, s.pos === "F" ? 1 : 0);
              add(`${k}rule`, right ? 1 : 0);
              if (lean === null) continue;
              add(`${k}${lean}n`);
              add(`${k}${lean}right`, lean === s.pos ? 1 : 0);
            }
          }
      }
    }
  }
}

/** Items 3: the placement swap, replayed on every game of the world with the engine's own inputs. */
function placementMetrics(
  w: World,
  ix: Index,
  cum: Cum,
  tag: string,
  relaxed: boolean,
  arm: "default" | "fitted",
  out: Metrics,
): void {
  const add = (k: string, v = 1) =>
    out.set(`${tag}|${k}`, (out.get(`${tag}|${k}`) ?? 0) + v);
  const skill = skillFn(w);
  const DRAWS = 10;
  for (const team of w.teams)
    for (let r = LEAN_FIRST; r < GAMES; r++) {
      const side = g(team.sideAt, r);
      const base = side.detail.result;
      const pool = poolAt(cum, r);
      const seatOf = new Map<string, "F" | "D">();
      for (const s of base.slots)
        if (s.personId !== null && s.position !== "G")
          seatOf.set(s.personId, roleOfSlot(s.slot) as "F" | "D");
      const cands: Candidate[] = [];
      let eligible = 0;
      let leaning = 0;
      for (const p of side.input.players) {
        const seat = seatOf.get(p.personId);
        if (seat === undefined) continue;
        if (Object.keys(p.ranks).length > 0) continue;
        if (!relaxed && p.previous !== undefined) continue;
        eligible++;
        const line = lineBefore(ix.bySkater.get(p.personId) ?? [], r);
        const lean: Lean =
          line.gp >= 10
            ? leanOf(
                leanProbF(
                  line,
                  arm === "default"
                    ? defaultRates(pool)
                    : fittedRates(w, ix, r, 1 - (team.id % 2)),
                  SPEC_LEAN.shrink,
                ),
                SPEC_LEAN,
              )
            : null;
        if (lean !== null) leaning++;
        cands.push({ id: p.personId, seat, lean });
      }
      const swaps = planSwaps(cands);
      add("games");
      add("eligible", eligible);
      add("leaning", leaning);
      if (eligible > 0) add("gamesWithEligible");
      if (leaning > 0) add("gamesWithLean");
      let after = base;
      if (swaps.length > 0) {
        const moveToF = new Set(swaps.map(([, d]) => d));
        const moveToD = new Set(swaps.map(([f]) => f));
        // The swap itself: each pair exchanges seats, after stage 2 (the engine cannot be fed a stage-1 result from
        // the sim, so the swapped people keep each other's unit and slot and nobody else moves).
        const exchange = new Map<string, string>();
        for (const [f, d] of swaps) {
          exchange.set(f, d);
          exchange.set(d, f);
        }
        after = {
          ...base,
          slots: base.slots.map((s) => ({
            ...s,
            personId:
              s.personId !== null
                ? (exchange.get(s.personId) ?? s.personId)
                : null,
          })),
        };
        const dressed = (res: typeof base) =>
          res.slots
            .filter((s) => s.personId !== null)
            .map((s) => s.personId as string)
            .sort();
        // The engine's own stage 2 after the swap, reached by forbidding each mover the seat it leaves (a rank of
        // No). Used for the lineup only where it reproduces the swap and changes who sits for nobody; stage 1 can
        // break ties differently once those two ranks change, and then the plain exchange above stands.
        const rebuilt = buildSmartDetailed({
          ...side.input,
          players: side.input.players.map((p) =>
            moveToF.has(p.personId)
              ? { ...p, ranks: { D: null } }
              : moveToD.has(p.personId)
                ? { ...p, ranks: { C: null, W: null } }
                : p,
          ),
        }).result;
        const sideOfIn = (res: typeof base, id: string) =>
          res.slots.find((s) => s.personId === id)?.position === "D"
            ? "D"
            : "F";
        const same =
          JSON.stringify(dressed(rebuilt)) === JSON.stringify(dressed(base)) &&
          JSON.stringify([...rebuilt.spares].sort()) ===
            JSON.stringify([...base.spares].sort()) &&
          dressed(base).every(
            (id) =>
              (sideOfIn(rebuilt, id) === sideOfIn(base, id)) !==
              (moveToF.has(id) || moveToD.has(id)),
          );
        add("rebuilt.tried");
        if (same) {
          add("rebuilt.ok");
          after = rebuilt;
        }
        // Who sits is unchanged.
        expect(dressed(after)).toEqual(dressed(base));
        expect([...after.spares].sort()).toEqual([...base.spares].sort());
        // And only the swapped people changed side.
        const sideOf = (res: typeof base, id: string) =>
          res.slots.find((s) => s.personId === id)?.position === "D"
            ? "D"
            : "F";
        for (const id of dressed(base)) {
          const was = sideOf(base, id);
          const now = sideOf(after, id);
          const moved = moveToF.has(id) || moveToD.has(id);
          expect(now === was).toBe(!moved);
        }
        add("changed");
        add("swaps", swaps.length);
        for (const [f, d] of swaps) {
          const tf = (w.skaters.get(f) as Skater).pos;
          const td = (w.skaters.get(d) as Skater).pos;
          // f moved to defence, d moved to forward.
          add("toD.trueD", tf === "D" ? 1 : 0);
          add("toD.trueF", tf === "F" ? 1 : 0);
          add("toF.trueF", td === "F" ? 1 : 0);
          add("toF.trueD", td === "D" ? 1 : 0);
          const before = Number(tf === "F") + Number(td === "D");
          const now = Number(tf === "D") + Number(td === "F");
          add("seatedRight.delta", now - before);
          if (before === 0 && now === 2) add("swap.fix");
          else if (before === 2 && now === 0) add("swap.break");
          else if (now > before) add("swap.better");
          else if (now < before) add("swap.worse");
          else add("swap.same");
        }
        // The seat of every skater in the true role, before and after, over the whole game.
      }
      for (const kind of POSITIONS) {
        const m0 = membersOf(base.slots, kind);
        const m1 = membersOf(after.slots, kind);
        if (new Set(m0.map((m) => m.unit)).size < 2) continue;
        const rng0 = rngFor(w.seed, "leanrand", tag, team.id, r, kind);
        const rng1 = rngFor(w.seed, "leanrand", tag, team.id, r, kind);
        let b0 = 0;
        let b1 = 0;
        for (let d = 0; d < DRAWS; d++) {
          b0 += measure(randomised(rng0, m0), skill, kind).b;
          b1 += measure(randomised(rng1, m1), skill, kind).b;
        }
        const x0 = measure(m0, skill, kind).b;
        const x1 = measure(m1, skill, kind).b;
        add(`b.${kind}.base`, x0);
        add(`b.${kind}.lean`, x1);
        add(`br.${kind}.base`, b0 / DRAWS);
        add(`br.${kind}.lean`, b1 / DRAWS);
        add(`n.${kind}`);
        if (swaps.length > 0) {
          add(`cb.${kind}.base`, x0);
          add(`cb.${kind}.lean`, x1);
          add(`cbr.${kind}.base`, b0 / DRAWS);
          add(`cbr.${kind}.lean`, b1 / DRAWS);
          add(`cn.${kind}`);
        }
        // Players in a seat that matches their true role, over every dressed skater.
        const right = (res: typeof base) =>
          res.slots.filter(
            (s) =>
              s.personId !== null &&
              s.position !== "G" &&
              (w.skaters.get(s.personId) as Skater).pos === roleOfSlot(s.slot),
          ).length;
        if (kind === "F") {
          add("seated.base", right(base));
          add("seated.lean", right(after));
          add("dressed", seatOf.size);
        }
      }
    }
}

function leanSeed(seed: number): Metrics {
  const out: Metrics = new Map();
  POOL_SEED = seed;
  const saved = UNSTATED;
  try {
    UNSTATED = 0.3;
    const w30 = generateWorld(seed, "smartmatch");
    const ix30 = indexOf(w30);
    const cum30 = cumulative(w30);
    leanTables(w30, ix30, cum30, out);
    for (const arm of ["default", "fitted"] as const)
      placementMetrics(w30, ix30, cum30, `${arm}|s30`, false, arm, out);
    UNSTATED = 1;
    const w100 = generateWorld(seed, "smartmatch");
    const ix100 = indexOf(w100);
    const cum100 = cumulative(w100);
    for (const arm of ["default", "fitted"] as const) {
      placementMetrics(w100, ix100, cum100, `${arm}|s100`, false, arm, out);
      placementMetrics(w100, ix100, cum100, `${arm}|s100r`, true, arm, out);
    }
  } finally {
    UNSTATED = saved;
  }
  return out;
}

test("lean measurement", {
  timeout: 3_600_000,
  skip: !process.env.SIM_LEAN,
}, () => {
  POOL.clear();
  const count = Number(process.env.SIM_LEAN);
  const seeds = Array.from({ length: count }, (_, i) => BASE_SEED + 7919 * i);
  const per = seeds.map((seed) => leanSeed(seed));
  const file = process.env.SIM_RAW;
  if (file)
    writeFileSync(
      file,
      JSON.stringify({ seeds, games: GAMES, per: per.map((m) => [...m]) }),
    );
  expect(per.length).toBe(count);
});

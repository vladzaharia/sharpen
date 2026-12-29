// Made-up seasons with known strengths, to count what the model says that is not so. Run whole by strength-sim-run.mjs.
import {
  examine,
  figures,
  type StrengthGame,
  strengths,
  totals,
  verdict,
} from "../src/team/strength/model";

export type Setting = {
  name: string;
  /** Log rates a team's attack and defense lie above the division, team by team. */
  power: (random: () => number) => number[];
  /** The night's own luck on each rate, 0 is plain Poisson. */
  night: number;
  divisions: number;
  /** A first game in which this many goals are scored against nobody in particular. */
  rout?: number;
};

const TEAMS = 8;
const GOALS = 4;
const HOME = 0.05;
/** Games a team has played where the season is looked at. */
export const POINTS = [8, 10, 12, 16, 20];

export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (random: () => number) =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
function poisson(mean: number, random: () => number) {
  const limit = Math.exp(-mean);
  let k = 0;
  for (let p = random(); p > limit; p *= random()) k++;
  return k;
}

const zero = () => Array<number>(TEAMS).fill(0);
export const SETTINGS: Setting[] = [1, 4].flatMap((divisions) =>
  [0, 0.3].flatMap((night): Setting[] => [
    { name: "equal", power: zero, night, divisions },
    {
      name: "one strong",
      power: () => zero().map((x, i) => (i ? x : 0.4)),
      night,
      divisions,
    },
    {
      name: "one weak",
      power: () => zero().map((x, i) => (i ? x : -0.4)),
      night,
      divisions,
    },
    {
      name: "mixed",
      power: (random) => zero().map(() => 0.25 * gauss(random)),
      night,
      divisions,
    },
    { name: "rout", power: zero, night, divisions, rout: 18 },
  ]),
);

/** One day of a round robin: team 0 stays, the rest turn. */
const pairs = (day: number): [number, number][] => {
  const turn = (i: number) => 1 + ((i - 1 + day) % (TEAMS - 1));
  const at = [0, ...Array.from({ length: TEAMS - 1 }, (_, i) => turn(i + 1))];
  return Array.from({ length: TEAMS / 2 }, (_, i): [number, number] => {
    const a = at[i] ?? 0;
    const b = at[TEAMS - 1 - i] ?? 0;
    return (day + i) % 2 ? [a, b] : [b, a];
  });
};

function division(
  setting: Setting,
  d: number,
  random: () => number,
): {
  games: StrengthGame[];
  power: number[];
  sits: number[];
  minutes: number[][];
} {
  const power = setting.power(random);
  // Sitting is a habit of its own: a team's rate of minors, with a misconduct now and then.
  const sits = power.map(() =>
    Math.exp(setting.name === "mixed" ? 0.2 * gauss(random) : 0),
  );
  const minutes = power.map((): number[] => []);
  const games: StrengthGame[] = [];
  const last = POINTS.at(-1) ?? 0;
  for (let day = 0; day < last; day++)
    for (const [i, [h, a]] of pairs(day).entries()) {
      const rate = (x: number, y: number, side: number) =>
        GOALS *
        Math.exp(
          (power[x] ?? 0) +
            -(power[y] ?? 0) +
            side +
            setting.night * gauss(random) -
            setting.night ** 2 / 2,
        );
      const routed = setting.rout && d === 0 && day === 0 && i === 0;
      games.push({
        gameRef: `${d}-${String(day).padStart(2, "0")}-${i}`,
        homeRef: `${d}:${h}`,
        awayRef: `${d}:${a}`,
        homeScore: routed
          ? (setting.rout ?? 0)
          : poisson(rate(h, a, HOME), random),
        awayScore: poisson(rate(a, h, -HOME), random),
        localStart: new Date(Date.UTC(2030, 0, 1 + day))
          .toISOString()
          .slice(0, 19),
      });
      for (const team of [h, a])
        minutes[team]?.push(
          2 * poisson(2.5 * (sits[team] ?? 1), random) +
            (random() < 0.08 ? 10 : 0),
        );
    }
  return { games, power, sits, minutes };
}

export type Count = { said: number; untrue: number; chances: number };
export type Result = {
  name: string;
  night: number;
  divisions: number;
  /** Of 100 seasons, those speaking at each point. */
  speaks: number[];
  pairs: Count;
  rows: Count;
  /** Of 100 seasons, those telling that the routed game's home team scores a lot, at each point. */
  routed: number[];
  /** The same for its away team letting in a lot. */
  conceded: number[];
};

const average = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

/** What each row is about, as the team does it over a whole round robin. */
function truths(power: number[], sits: number[]) {
  const over = (f: (mine: number, other: number) => number) =>
    power.map((mine, i) =>
      average(power.filter((_, j) => j !== i).map((other) => f(mine, other))),
    );
  return {
    goalsFor: over((mine, other) => Math.exp(mine - other)),
    goalsAgainst: over((mine, other) => Math.exp(other - mine)),
    penaltyMinutes: sits,
  };
}

export function simulate(setting: Setting, seasons: number, seed = 1): Result {
  const random = seeded(seed);
  const speaks = POINTS.map(() => 0);
  const pair = { said: 0, untrue: 0, chances: 0 };
  const row = { said: 0, untrue: 0, chances: 0 };
  const routed = POINTS.map(() => 0);
  const conceded = POINTS.map(() => 0);
  for (let s = 0; s < seasons; s++) {
    const made = Array.from({ length: setting.divisions }, (_, d) =>
      division(setting, d, random),
    );
    for (const [p, point] of POINTS.entries()) {
      const played = made.map((m) => m.games.slice(0, point * (TEAMS / 2)));
      const exam = examine(played);
      const { speaking } = exam;
      if (speaking) speaks[p] = (speaks[p] ?? 0) + 1;
      for (const [d, m] of made.entries()) {
        const games = played[d] ?? [];
        const rated = strengths(games);
        for (let a = 0; a < TEAMS; a++)
          for (let b = a + 1; b < TEAMS; b++) {
            const us = rated.get(`${d}:${a}`);
            const them = rated.get(`${d}:${b}`);
            if (!us || !them) continue;
            pair.chances++;
            if (!speaking) continue;
            const word = verdict(us, them);
            if (word !== "stronger" && word !== "weaker") continue;
            pair.said++;
            const truth = (m.power[b] ?? 0) - (m.power[a] ?? 0);
            if (word === "stronger" ? truth <= 0 : truth >= 0) pair.untrue++;
          }
        const counted = totals(games);
        for (const [team, t] of counted) {
          const i = Number(team.split(":")[1]);
          t.minutes = (m.minutes[i] ?? [])
            .slice(0, point)
            .reduce((x, y) => x + y, 0);
        }
        const truth = truths(m.power, m.sits);
        const told = figures([...counted.values()]);
        // The rout: its home team told to score a lot, its away team to let in a lot.
        const game = d === 0 ? games[0] : undefined;
        if (game && told.get(game.homeRef)?.goalsFor.told === "high")
          routed[p] = (routed[p] ?? 0) + 1;
        if (game && told.get(game.awayRef)?.goalsAgainst.told === "high")
          conceded[p] = (conceded[p] ?? 0) + 1;
        for (const [team, f] of told) {
          const i = Number(team.split(":")[1]);
          for (const key of [
            "goalsFor",
            "goalsAgainst",
            "penaltyMinutes",
          ] as const) {
            row.chances++;
            const figure = f[key];
            // A goals figure that failed its own exam is told of nobody.
            if (!figure?.told) continue;
            if (key !== "penaltyMinutes" && exam[key].silenced) continue;
            row.said++;
            const apart = (truth[key][i] ?? 0) - average(truth[key]);
            if (figure.told === "high" ? apart <= 1e-9 : apart >= -1e-9)
              row.untrue++;
          }
        }
      }
    }
  }
  return {
    name: setting.name,
    night: setting.night,
    divisions: setting.divisions,
    speaks: speaks.map((n) => Math.round((100 * n) / seasons)),
    pairs: pair,
    rows: row,
    routed: routed.map((n) => Math.round((100 * n) / seasons)),
    conceded: conceded.map((n) => Math.round((100 * n) / seasons)),
  };
}

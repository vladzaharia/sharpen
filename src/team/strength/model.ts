// How strong each team of a division is, from final scores alone, and which of its figures are sure enough to say.
import { between, type Game, pull, spread } from "../coaching/record/usual";

export type StrengthGame = {
  gameRef: string;
  homeRef: string;
  awayRef: string;
  homeScore: number;
  awayScore: number;
  localStart?: string | null;
};

export type TeamStrength = {
  games: number;
  /** Goals a game better than the division's average, opponents counted in, pulled toward zero. */
  rating: number;
  /** The goal difference a game, each game held to five either way as the rating counts it. */
  difference: number;
  /** How far the rating may be off: its own standard deviation. */
  doubt: number;
  /** The luck (variance) of one game's margin in this division. */
  luck: number;
};

/** Games a team needs before anything about it is said. */
export const MIN_GAMES = 5;
/** Home side's goals. */
const HOME = 0.2;
const CAP = 5;
/** One game's luck before the division has shown its own, and how many games that start weighs. */
const LUCK = 2.7;
const LUCK_GAMES = 20;
/** How far teams lie apart before the division has shown it. */
const APART = 0.8;

const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

/** Every team of these games, rated. Pass only the games before the day asked about. */
export function strengths(games: StrengthGame[]): Map<string, TeamStrength> {
  const rows = new Map<string, { margin: number; o: string }[]>();
  const add = (team: string, o: string, goals: number) => {
    let list = rows.get(team);
    if (!list) {
      list = [];
      rows.set(team, list);
    }
    list.push({ margin: Math.max(-CAP, Math.min(CAP, goals)), o });
  };
  for (const g of games) {
    add(g.homeRef, g.awayRef, g.homeScore - g.awayScore);
    add(g.awayRef, g.homeRef, g.awayScore - g.homeScore);
  }
  const repeat = [...rows.values()].filter((list) => list.length > 1);
  const means = repeat.map((list) => mean(list.map((r) => r.margin)));
  let squares = 0;
  let free = 0;
  repeat.forEach((list, i) => {
    for (const r of list) squares += (r.margin - (means[i] ?? 0)) ** 2;
    free += list.length - 1;
  });
  const luck = (squares + LUCK_GAMES * LUCK ** 2) / (free + LUCK_GAMES);
  const played = repeat.length ? mean(repeat.map((list) => list.length)) : 0;
  let own = APART ** 2;
  if (means.length >= 4) {
    const middle = mean(means);
    const variance =
      means.reduce((a, m) => a + (m - middle) ** 2, 0) / (means.length - 1);
    own = Math.max(0, variance - luck / played);
  }
  const w = Math.min(1, played / 30);
  // The last term keeps an even division after 30 games from dividing by nothing.
  const k = luck / ((1 - w) * APART ** 2 + w * own + 0.001);
  let rating = new Map<string, number>();
  // One pass without the opponents, then eight with them.
  for (let pass = 0; pass <= 8; pass++)
    rating = new Map(
      [...rows].map(([team, list]) => [
        team,
        list.reduce((a, r) => a + r.margin + (rating.get(r.o) ?? 0), 0) /
          (list.length + k),
      ]),
    );
  return new Map(
    [...rows].map(([team, list]) => [
      team,
      {
        games: list.length,
        rating: rating.get(team) ?? 0,
        difference: mean(list.map((r) => r.margin)),
        doubt: Math.sqrt(luck / (list.length + k)),
        luck,
      },
    ]),
  );
}

/** The standard normal's share below z (Abramowitz and Stegun 7.1.26). */
function normal(z: number) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const tail =
    t *
    (0.254829592 +
      t *
        (-0.284496736 +
          t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
    Math.exp(-x * x);
  return z < 0 ? tail / 2 : 1 - tail / 2;
}

/** The chance that the home side wins, a tie counting half. */
export const chance = (home: TeamStrength, away: TeamStrength) =>
  normal((HOME + home.rating - away.rating) / Math.sqrt(home.luck));

/** Between these our chance of winning is even. */
const EVEN = [0.42, 0.58] as const;
/** A pair is called where its difference is this many of its own standard deviations. */
const CLEAR = 1.6449;

/** What the other team is to us: null where neither side nor evenness can be said. */
export function verdict(
  us: TeamStrength,
  them: TeamStrength,
): "stronger" | "weaker" | "even" | null {
  if (Math.min(us.games, them.games) < MIN_GAMES) return null;
  // On neutral ice: who is at home is not known.
  const ours = (chance(us, them) + 1 - chance(them, us)) / 2;
  if (ours >= EVEN[0] && ours <= EVEN[1]) return "even";
  const apart = them.rating - us.rating;
  // The shown differences must lean the same way as the word.
  if (
    Math.abs(apart) < CLEAR * Math.hypot(us.doubt, them.doubt) ||
    apart * (them.difference - us.difference) <= 0
  )
    return null;
  return apart > 0 ? "stronger" : "weaker";
}

export type TeamTotals = {
  team: string;
  games: number;
  /** Goals scored and let in, game by game. */
  scored: number[];
  conceded: number[];
  /** Penalty minutes over those games, or null where they are not known whole. */
  minutes: number | null;
};

/** Each team's goals over these games. Penalty minutes are not in a score. */
export function totals(games: StrengthGame[]): Map<string, TeamTotals> {
  const teams = new Map<string, TeamTotals>();
  const add = (team: string, goalsFor: number, goalsAgainst: number) => {
    let t = teams.get(team);
    if (!t) {
      t = { team, games: 0, scored: [], conceded: [], minutes: null };
      teams.set(team, t);
    }
    t.games++;
    t.scored.push(goalsFor);
    t.conceded.push(goalsAgainst);
  };
  for (const g of games) {
    add(g.homeRef, g.homeScore, g.awayScore);
    add(g.awayRef, g.awayScore, g.homeScore);
  }
  return teams;
}

export type Figure = {
  /** The plain fact, a game. */
  value: number;
  /** The division's, a game. */
  usual: number;
  pulled: number;
  /** The side of the usual the team is surely on. */
  told: "high" | "low" | null;
};

export type TeamFigures = {
  games: number;
  goalsFor: Figure;
  goalsAgainst: Figure;
  penaltyMinutes: Figure | null;
};

type Key = "goalsFor" | "goalsAgainst" | "minutes";
/** Per figure: the luck of one game in usuals, and how far teams lie apart to start with. */
const FIGURES: Record<Key, { luck: number; start: number }> = {
  goalsFor: { luck: 1, start: 0.4 },
  goalsAgainst: { luck: 1, start: 0.4 },
  minutes: { luck: 5, start: 1.1 },
};
const REPEATS = 0.3;
/** Of the half range of 80 in 100: the whole range lies on one side of the usual. */
const SURE = 1;

const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
const PER_GAME = { goalsFor: "scored", goalsAgainst: "conceded" } as const;

function figure(teams: TeamTotals[], key: Key) {
  const total = (t: TeamTotals) =>
    key === "minutes" ? t.minutes : sum(t[PER_GAME[key]]);
  const known = teams.filter((t) => total(t) !== null && t.games > 0);
  const games = known.reduce((a, t) => a + t.games, 0);
  const usual = sum(known.map((t) => total(t) ?? 0)) / (games || 1);
  // What is told is decided with no game counted further than five above the usual, so that one rout tells nothing.
  // What is shown stays as played. Minutes are season totals and show no games.
  const counted =
    key === "minutes"
      ? undefined
      : known.map((t) => t[PER_GAME[key]].map((g) => Math.min(g, usual + CAP)));
  const played =
    key === "minutes" ? undefined : between(known.map((t) => t[PER_GAME[key]]));
  /** Every team's figure pulled toward the middle of these season sums. */
  const pulls = (sums: number[]) => {
    const middle = sum(sums) / (games || 1);
    // One game's luck: what the usual would give, or what the games themselves, as played, show where that is more.
    // A usual of nothing has no luck to measure against.
    const v = Math.max(FIGURES[key].luck * middle, played ?? 0) || 1;
    const own = known.map((t, i) =>
      Array<Game>(t.games).fill({ x: (sums[i] ?? 0) / t.games, v }),
    );
    const apart = spread(FIGURES[key].start, own);
    return known.map((t, i) => ({
      ...pull(own[i] ?? [], middle, apart),
      middle,
      share: apart ** 2 / (apart ** 2 + v / t.games),
    }));
  };
  const whole = known.map((t) => total(t) ?? 0);
  const all = pulls(whole);
  const decided = counted ? pulls(counted.map(sum)) : all;
  return new Map(
    known.map((t, i): [string, Figure] => {
      const value = (whole[i] ?? 0) / t.games;
      const p = decided[i];
      const sure =
        p !== undefined &&
        usual > 0 &&
        t.games >= MIN_GAMES &&
        p.share >= REPEATS &&
        Math.abs(p.value - p.middle) >= (SURE * (p.high - p.low)) / 2 &&
        // The word and the shown numbers lean the same way.
        (p.value - p.middle) * (value - usual) > 0;
      return [
        t.team,
        {
          value,
          usual,
          pulled: all[i]?.value ?? usual,
          told: sure ? (p.value > p.middle ? "high" : "low") : null,
        },
      ];
    }),
  );
}

/** The figures of every team of one division. */
export function figures(teams: TeamTotals[]): Map<string, TeamFigures> {
  const scored = figure(teams, "goalsFor");
  const given = figure(teams, "goalsAgainst");
  const sat = figure(teams, "minutes");
  return new Map(
    teams.flatMap((t): [string, TeamFigures][] => {
      const goalsFor = scored.get(t.team);
      const goalsAgainst = given.get(t.team);
      return goalsFor && goalsAgainst
        ? [
            [
              t.team,
              {
                games: t.games,
                goalsFor,
                goalsAgainst,
                penaltyMinutes: sat.get(t.team) ?? null,
              },
            ],
          ]
        : [];
    }),
  );
}

export type FigureExam = { told: number; right: number; silenced: boolean };
export type Exam = {
  /** Games forecast from earlier days with both teams at five or more. */
  counted: number;
  /** Mean log loss over the latest of them, and the plain guess's; null with none. */
  miss: number | null;
  plainMiss: number | null;
  speaking: boolean;
  goalsFor: FigureExam;
  goalsAgainst: FigureExam;
};

const COUNTED_BEFORE_SPEAKING = 30;
const WINDOW = 60;
/** Luck alone gives a gain this many standard errors high in one season of ten. */
const BY_CHANCE = 1.2816;

/** Whether the gains over the plain guess are more than luck would give over so many games. */
function earned(gains: number[]) {
  if (gains.length < COUNTED_BEFORE_SPEAKING) return false;
  const middle = mean(gains);
  const variance =
    gains.reduce((a, g) => a + (g - middle) ** 2, 0) / (gains.length - 1);
  return middle > BY_CHANCE * Math.sqrt(variance / gains.length);
}
/** The plain guess's home share to start with, and how many games that weighs. */
const HOME_SHARE = 0.54;
const HOME_SHARE_GAMES = 10;

type Timed = StrengthGame & { day: string };
const timed = (games: StrengthGame[]) =>
  games
    .flatMap((g): Timed[] =>
      g.localStart ? [{ ...g, day: g.localStart.slice(0, 10) }] : [],
    )
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) || a.gameRef.localeCompare(b.gameRef),
    );
const loss = (p: number, won: number) =>
  -(won * Math.log(p) + (1 - won) * Math.log(1 - p));

type Forecast = { day: string; gameRef: string; p: number; won: number };

function forecasts(games: Timed[]): Forecast[] {
  const out: Forecast[] = [];
  let day = "";
  let known = new Map<string, TeamStrength>();
  for (const [i, g] of games.entries()) {
    if (g.day !== day) {
      day = g.day;
      known = strengths(games.slice(0, i));
    }
    const home = known.get(g.homeRef);
    const away = known.get(g.awayRef);
    if (!home || !away || Math.min(home.games, away.games) < MIN_GAMES)
      continue;
    const margin = g.homeScore - g.awayScore;
    out.push({
      day,
      gameRef: g.gameRef,
      p: chance(home, away),
      won: margin > 0 ? 1 : margin < 0 ? 0 : 0.5,
    });
  }
  return out;
}

/** At each team's halfway game: was the side told then the side of its later games? */
function examineFigures(divisions: Timed[][]) {
  const exam = {
    goalsFor: { told: 0, right: 0 },
    goalsAgainst: { told: 0, right: 0 },
  };
  // A team met across divisions is examined where it played most.
  const own = new Map<string, { games: Timed[]; all: Timed[] }>();
  for (const all of divisions)
    for (const team of totals(all).keys()) {
      const games = all.filter((g) => g.homeRef === team || g.awayRef === team);
      if (games.length > (own.get(team)?.games.length ?? 0))
        own.set(team, { games, all });
    }
  for (const [team, { games, all }] of own) {
    const cut = games[Math.floor(games.length / 2)]?.day;
    if (!cut) continue;
    const then = figures([
      ...totals(all.filter((g) => g.day < cut)).values(),
    ]).get(team);
    const later = totals(games.filter((g) => g.day >= cut)).get(team);
    if (!then || !later) continue;
    for (const key of ["goalsFor", "goalsAgainst"] as const) {
      const { told, usual } = then[key];
      if (!told) continue;
      const after = mean(later[PER_GAME[key]]);
      exam[key].told++;
      if (told === "high" ? after > usual : after < usual) exam[key].right++;
    }
  }
  const judged = (f: { told: number; right: number }) => ({
    ...f,
    silenced: f.told >= 20 && f.right / f.told < 0.6,
  });
  return {
    goalsFor: judged(exam.goalsFor),
    goalsAgainst: judged(exam.goalsAgainst),
  };
}

/**
 * The exam by replay over the divisions of one league season: each game forecast from earlier days of its division only,
 * then counted, once however many divisions hold it. A game without a start is left out.
 */
export function examine(divisions: StrengthGame[][]): Exam {
  const seasons = divisions.map(timed);
  const byGame = new Map<string, Forecast>();
  for (const games of seasons)
    for (const f of forecasts(games))
      if (!byGame.has(f.gameRef)) byGame.set(f.gameRef, f);
  const all = [...byGame.values()].sort(
    (a, b) => a.day.localeCompare(b.day) || a.gameRef.localeCompare(b.gameRef),
  );
  let day = "";
  let wins = 0;
  let games = 0;
  let share = HOME_SHARE;
  const misses = all.map((f, i) => {
    if (f.day !== day) {
      day = f.day;
      for (const earlier of all.slice(games, i)) wins += earlier.won;
      games = i;
      share =
        (wins + HOME_SHARE * HOME_SHARE_GAMES) / (games + HOME_SHARE_GAMES);
    }
    return { own: loss(f.p, f.won), plain: loss(share, f.won) };
  });
  const latest = misses.slice(-WINDOW);
  const miss = latest.length ? mean(latest.map((m) => m.own)) : null;
  const plainMiss = latest.length ? mean(latest.map((m) => m.plain)) : null;
  return {
    counted: all.length,
    miss,
    plainMiss,
    speaking: earned(latest.map((m) => m.plain - m.own)),
    ...examineFigures(seasons),
  };
}

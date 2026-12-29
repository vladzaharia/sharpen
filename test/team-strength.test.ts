import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { teamModule } from "../src/team/module";
import {
  chance,
  examine,
  figures,
  type StrengthGame,
  strengths,
  type TeamStrength,
  totals,
  verdict,
} from "../src/team/strength/model";
import { divisionFigures, teamStrength } from "../src/team/strength/read";
import { workshop } from "./helpers";
import { SETTINGS, seeded, simulate } from "./strength-sim";
import { useTeamModule } from "./team-stub";

type Row = [string, string, number, number];
const dayOf = (i: number) =>
  new Date(Date.UTC(2030, 0, 1 + i)).toISOString().slice(0, 10);
const game = (
  [home, away, homeScore, awayScore]: Row,
  day: number,
  ref: string,
): StrengthGame => ({
  gameRef: ref,
  homeRef: home,
  awayRef: away,
  homeScore,
  awayScore,
  localStart: `${dayOf(day)}T19:00:00`,
});

const ROUNDS = [
  [
    ["A", "B"],
    ["C", "D"],
  ],
  [
    ["C", "A"],
    ["D", "B"],
  ],
  [
    ["A", "D"],
    ["B", "C"],
  ],
] as const;
/** A division of four playing two games a day, each team scoring what `goals` gives it. */
const season = (days: number, goals: Record<string, number>) =>
  Array.from({ length: days }, (_, day) =>
    (ROUNDS[day % 3] ?? ROUNDS[0]).map(([h, a], i) =>
      game(
        [h, a, goals[h] ?? 0, goals[a] ?? 0],
        day,
        `g${String(day).padStart(3, "0")}-${i}`,
      ),
    ),
  ).flat();
const UNEVEN = { A: 8, B: 5, C: 3, D: 1 };
const lossOf = (p: number, won: number) =>
  -(won * Math.log(p) + (1 - won) * Math.log(1 - p));
const forecast = (
  known: Map<string, TeamStrength>,
  home: string,
  away: string,
) => {
  const h = known.get(home);
  const a = known.get(away);
  if (!h || !a) throw new Error("unknown team");
  return chance(h, a);
};
const sum = (exam: { miss: number | null; counted: number }) =>
  (exam.miss ?? 0) * exam.counted;

describe("strength", () => {
  // The expected numbers are those of the measuring program (selfq) on the same games.
  it("rates a hand-worked division of four as measured", () => {
    const rows: Row[] = [
      ["A", "B", 7, 1],
      ["C", "D", 3, 3],
      ["A", "C", 4, 2],
      ["B", "D", 2, 5],
      ["A", "D", 6, 0],
      ["B", "C", 1, 4],
      ["D", "A", 2, 3],
      ["C", "B", 5, 4],
      ["A", "B", 9, 0],
      ["C", "D", 2, 1],
      ["D", "B", 4, 4],
      ["C", "A", 1, 2],
    ];
    const rated = strengths(rows.map((r, i) => game(r, i, `g${i}`)));
    const r = (team: string) => rated.get(team)?.rating ?? Number.NaN;
    expect(rated.get("A")?.luck).toBeCloseTo(5.903333333333334, 10);
    expect(r("A") - r("B")).toBeCloseTo(3.0530305724447944, 10);
    expect(r("C") - r("D")).toBeCloseTo(0.5088384287407991, 10);
    expect(r("D") - r("A")).toBeCloseTo(-1.9505473101730628, 10);
    expect(forecast(rated, "A", "B")).toBeCloseTo(0.9096940438570615, 6);
    expect(forecast(rated, "C", "D")).toBeCloseTo(0.6147579618146222, 6);
    expect(forecast(rated, "D", "A")).toBeCloseTo(0.23561308544237503, 6);
    // The shown difference holds each game to five, as the rating does.
    expect(rated.get("A")?.difference).toBeCloseTo((5 + 2 + 5 + 1 + 5 + 1) / 6);
  });

  it("counts from the sixth game on, and a tie as half", () => {
    const five = season(5, UNEVEN);
    expect(examine([five]).counted).toBe(0);
    const tie = game(["A", "B", 2, 2], 5, "tie");
    const exam = examine([[...five, tie]]);
    expect(exam.counted).toBe(1);
    expect(exam.miss).toBeCloseTo(
      lossOf(forecast(strengths(five), "A", "B"), 0.5),
      10,
    );
  });

  it("forecasts from earlier days only", () => {
    const past = season(9, UNEVEN);
    const known = strengths(past);
    const before = examine([past]);
    const later = [
      game(["A", "D", 0, 9], 20, "x"),
      game(["B", "C", 0, 9], 20, "y"),
    ];
    const after = examine([[...past, ...later]]);
    expect(after.counted).toBe(before.counted + 2);
    expect(sum(after) - sum(before)).toBeCloseTo(
      lossOf(forecast(known, "A", "D"), 0) +
        lossOf(forecast(known, "B", "C"), 0),
      10,
    );
    expect(
      examine([
        [...past, { ...game(["A", "D", 0, 9], 20, "x"), localStart: null }],
      ]),
    ).toEqual(before);
  });

  it("is silent at 29 counted games and speaks at 30", () => {
    const thirty = season(20, UNEVEN);
    expect(examine([thirty.slice(0, -1)])).toMatchObject({
      counted: 29,
      speaking: false,
    });
    expect(examine([thirty])).toMatchObject({ counted: 30, speaking: true });
  });

  it("falls silent when it misses more than the plain guess", () => {
    // Whoever the ratings think weaker wins by five.
    const games = season(5, UNEVEN);
    for (let day = 5; day < 30; day++) {
      const known = strengths(games);
      games.push(
        ...season(day + 1, UNEVEN)
          .slice(-2)
          .map((g) => {
            const home = forecast(known, g.homeRef, g.awayRef) < 0.5;
            return { ...g, homeScore: home ? 5 : 0, awayScore: home ? 0 : 5 };
          }),
      );
    }
    const exam = examine([games]);
    expect(exam.counted).toBeGreaterThanOrEqual(30);
    expect(exam.miss ?? 0).toBeGreaterThan(exam.plainMiss ?? 1);
    expect(exam.speaking).toBe(false);
  });

  it("stays silent on a gain that luck gives", () => {
    // Every game a coin, so whatever the ratings gain over the plain guess is luck.
    let speaking = 0;
    const random = seeded(7);
    for (let i = 0; i < 100; i++) {
      const coins = season(20, UNEVEN).map((g) => ({
        ...g,
        homeScore: Math.floor(random() * 9),
        awayScore: Math.floor(random() * 9),
      }));
      if (examine([coins]).speaking) speaking++;
    }
    expect(speaking).toBeLessThanOrEqual(10);
  });

  it("calls a pair only where the difference is clear", () => {
    const rated = strengths(season(12, UNEVEN));
    const [a, b, d] = ["A", "B", "D"].map((team) => rated.get(team));
    if (!a || !b || !d) throw new Error("unknown team");
    expect(verdict(d, a)).toBe("stronger");
    expect(verdict(a, d)).toBe("weaker");
    expect(verdict(a, { ...b, doubt: 9 })).toBeNull();
    expect(verdict(a, a)).toBe("even");
    expect(verdict(a, { ...d, games: 4 })).toBeNull();
  });

  it("counts a game held by two divisions once", () => {
    const games = season(20, UNEVEN);
    expect(examine([games, games])).toMatchObject({
      counted: examine([games]).counted,
      miss: examine([games]).miss,
    });
  });
});

describe("figures", () => {
  const told = (games: StrengthGame[]) =>
    [...figures([...totals(games).values()])].flatMap(([team, f]) =>
      (["goalsFor", "goalsAgainst"] as const).flatMap((key) =>
        f[key].told ? [`${team} ${key} ${f[key].told}`] : [],
      ),
    );

  it("tells nothing of an even division", () => {
    expect(told(season(12, { A: 4, B: 4, C: 4, D: 4 }))).toEqual([]);
  });

  it("tells goals of an uneven division at eight games, none at four", () => {
    expect(told(season(8, UNEVEN))).toContain("A goalsFor high");
    expect(told(season(8, UNEVEN))).toContain("D goalsFor low");
    expect(told(season(4, UNEVEN))).toEqual([]);
  });

  it("tells nothing from one rout", () => {
    const games = season(8, { A: 4, B: 4, C: 4, D: 4 });
    games[0] = { ...(games[0] as StrengthGame), homeScore: 18 };
    expect(told(games)).toEqual([]);
    // The rout is still shown as played.
    expect(figures([...totals(games).values()]).get("A")?.goalsFor.value).toBe(
      (18 + 7 * 4) / 8,
    );
  });

  it("examines the side told at the halfway game", () => {
    expect(examine([season(20, UNEVEN)]).goalsFor).toMatchObject({
      right: examine([season(20, UNEVEN)]).goalsFor.told,
      silenced: false,
    });
    expect(examine([season(20, UNEVEN)]).goalsFor.told).toBeGreaterThan(0);
  });
});

describe("the stored division", () => {
  let restore = () => {};
  beforeAll(() => {
    restore = useTeamModule(teamModule);
  });
  afterAll(() => restore());

  const SEASON = { provider: "p", leagueRef: "l", seasonRef: "s" };

  it("hides penalty minutes where a person was left out", async () => {
    await runInDurableObject(workshop(), async (_, state) => {
      const sql = state.storage.sql;
      for (const g of season(6, UNEVEN))
        sql.exec(
          "INSERT INTO division_results (provider, league_ref, season_ref, division_ref, game_ref, home_ref, away_ref, home_score, away_score, local_start, fetched_at) VALUES ('p', 'l', 's', 'd', ?, ?, ?, ?, ?, ?, 1000)",
          g.gameRef,
          g.homeRef,
          g.awayRef,
          g.homeScore,
          g.awayScore,
          g.localStart,
        );
      const skater = (team: string, ref: string, goals: number, at = 1000) =>
        sql.exec(
          "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, pim, fetched_at) VALUES ('p', 'l', 's', 'd', ?, ?, 'n', 6, ?, 0, ?, 12, ?)",
          team,
          ref,
          goals,
          goals,
          at,
        );
      skater("D", "d1", 0);
      skater("A", "a1", 24);
      skater("A", "a2", 24);
      skater("B", "b1", 30);
      skater("B", "b2", 0);
      // C's totals are from an earlier read than its results.
      skater("C", "c1", 18, -1_000_000);
      const whole = divisionFigures(sql, SEASON, "d");
      expect(whole.get("B")?.penaltyMinutes?.value).toBe(4);
      // With a game outside the division, a team's season minutes cover more than the games counted.
      const outside = (home: string) =>
        sql.exec(
          "INSERT INTO division_results (provider, league_ref, season_ref, division_ref, game_ref, home_ref, away_ref, home_score, away_score, local_start, fetched_at) VALUES ('p', 'l', 's', 'd', ?, ?, 'other', 20, 0, '2030-02-01T19:00:00', 1000)",
          `x-${home}`,
          home,
        );
      outside("B");
      expect(
        divisionFigures(sql, SEASON, "d").get("B")?.penaltyMinutes,
      ).toBeNull();
      sql.exec("DELETE FROM division_results WHERE game_ref = 'x-B'");
      expect(whole.get("C")?.penaltyMinutes).toBeNull();
      expect(whole.get("D")?.penaltyMinutes).toBeNull();
      sql.exec(
        "INSERT INTO forgotten_league_players (provider, league_ref, player_ref) VALUES ('p', 'l', 'a2')",
      );
      for (const team of divisionFigures(sql, SEASON, "d").values())
        expect(team.penaltyMinutes).toBeNull();
      // A game against a team of another division says nothing about this one.
      outside("A");
      expect(divisionFigures(sql, SEASON, "d").has("other")).toBe(false);
      const rated = teamStrength(sql, SEASON, "d");
      expect(rated.speaking).toBe(false);
      expect(rated.teams.get("A")?.games).toBe(6);
    });
  });
});

// A small fixed part of the simulation; the whole of it is `node test/strength-sim-run.mjs`.
describe("made-up seasons", () => {
  const run = (name: string) => {
    const setting = SETTINGS.find(
      (s) => s.name === name && s.divisions === 4 && s.night === 0,
    );
    if (!setting) throw new Error("unknown setting");
    return simulate(setting, 40);
  };
  const untrue = (c: { said: number; untrue: number }) => c.untrue / c.said;

  it("rarely speaks of equal teams", () => {
    for (const share of run("equal").speaks)
      expect(share).toBeLessThanOrEqual(10);
    const rout = run("rout");
    for (const share of [...rout.routed, ...rout.conceded])
      expect(share).toBeLessThanOrEqual(5);
  });

  it("speaks of mixed strengths, and truly", () => {
    const mixed = run("mixed");
    expect(mixed.speaks.at(-1)).toBeGreaterThanOrEqual(60);
    expect(untrue(mixed.pairs)).toBeLessThanOrEqual(0.1);
    expect(untrue(mixed.rows)).toBeLessThanOrEqual(0.1);
  });
});

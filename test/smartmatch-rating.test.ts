import { describe, expect, it } from "vitest";
import {
  ageWeight,
  BAND_WIDTH,
  correctedValue,
  type GameEvidence,
  gameValue,
  levelOf,
  NO_EVIDENCE,
  type PairGame,
  pairKey,
  pairScore,
  pairScores,
  rateRole,
  rateTeam,
  SHRINKAGE_K,
  WORKING_LINES,
  Y_MAX,
} from "../src/team/smartmatch/rating";

const MU0 = 0.5;
const recent = (ys: number[]) => ys.map((y) => ({ w: 1, y }));
const row = (over: Partial<GameEvidence>): GameEvidence => ({
  gameId: "g1",
  personId: "p1",
  role: "F",
  day: 0,
  pim: 0,
  credits: null,
  goals: 0,
  assists: 0,
  mates: [],
  ...over,
});
const fixed3 = (n: number) => Number(n.toFixed(3));

describe("worked examples, forward, mu0 0.50", () => {
  const table: [string, number[], number, number, number][] = [
    ["A", [1.0, 0, 1.7, 0.7, 0, 0], 0.54, 0, 0.46],
    ["A with linemates", [0.94, -0.06, 1.64, 0.64, 0, 0], 0.516, 0, 0.46],
    ["B", [0.5, 0, 0, 0, 0, 0], 0.25, -1, 0.46],
    ["C", [Y_MAX, 0, 0], 0.714, 1, 0.55],
  ];
  it.each(table)("%s", (_name, ys, mu, band, u) => {
    const r = rateRole("F", MU0, recent(ys));
    const level = levelOf(r, MU0);
    expect(fixed3(r.mu)).toBe(mu);
    expect(level.band).toBe(band);
    // u is given to two decimals, at k 4 and a band width of 0.24.
    expect(Math.abs(level.u - u)).toBeLessThan(0.006);
  });

  it("A with attended linemates averaging 0.70 loses 0.06 per game", () => {
    expect(correctedValue(1.0, 0.7, MU0)).toBeCloseTo(0.94, 10);
    expect(correctedValue(0, 0.7, MU0)).toBeCloseTo(-0.06, 10);
  });

  it("D, unlinked: baseline and wide uncertainty", () => {
    const r = rateRole("F", MU0, []);
    expect(r.mu).toBe(MU0);
    expect(levelOf(r, MU0)).toEqual({ band: 0, u: Number.POSITIVE_INFINITY });
  });

  it("C: four goals cap at the maximum value", () => {
    const y = gameValue(row({ goals: 4 }));
    expect(y).toBe(4);
    expect(correctedValue(y, MU0, MU0)).toBe(Y_MAX);
  });
});

describe("game value", () => {
  it("totals only", () => {
    expect(gameValue(row({ goals: 1, assists: 2, pim: 2 }))).toBeCloseTo(
      1 + 1.2 - 0.15,
      10,
    );
  });
  it("detail rows weight by role and situation, and cap penalty minutes", () => {
    const y = gameValue(
      row({
        credits: [
          { as: "G", situation: "EV" },
          { as: "G", situation: "EN" },
          { as: "A1", situation: "PP" },
          { as: "A2", situation: "EV" },
        ],
        pim: 10,
      }),
    );
    expect(y).toBeCloseTo(1 + 0.5 + 0.7 * 0.8 + 0.5 - 0.3, 10);
  });
});

describe("single-game movement bound", () => {
  const bound = (n: number, k: number) => (Y_MAX - MU0) / (k + n + 1);

  it("holds with y' at its maximum, for a newcomer and after 12 games", () => {
    for (const prior of [0, 12]) {
      const before = rateRole("F", MU0, recent(Array(prior).fill(MU0)));
      const after = rateRole(
        "F",
        MU0,
        recent([...Array(prior).fill(MU0), Y_MAX]),
      );
      const moved = after.mu - before.mu;
      expect(moved).toBeGreaterThan(0);
      expect(moved).toBeLessThanOrEqual(
        bound(before.nEff, SHRINKAGE_K.F) + 1e-12,
      );
    }
    expect(fixed3(bound(0, 12))).toBe(0.192);
    expect(fixed3(bound(12, 12))).toBe(0.1);
  });

  it("holds for a player with prior evidence at the rating's own value", () => {
    const base = recent([0.4, 0, 0, 0.8, 0.2]);
    const before = rateRole("F", MU0, base);
    const after = rateRole("F", MU0, [...base, { w: 1, y: Y_MAX }]);
    // The exact bound is measured from the rating the game lands on. It equals
    // the design's (Y_MAX - mu0)/(k + n + 1) when the rating is at or above mu0,
    // and is larger by (mu0 - mu)/(k + n + 1) when it is below.
    const exact = (Y_MAX - before.mu) / (SHRINKAGE_K.F + before.nEff + 1);
    expect(after.mu - before.mu).toBeCloseTo(exact, 12);
    expect(before.mu).toBeLessThan(MU0);
    expect(after.mu - before.mu).toBeLessThanOrEqual(
      bound(before.nEff, SHRINKAGE_K.F) +
        (MU0 - before.mu) / (SHRINKAGE_K.F + before.nEff + 1) +
        1e-12,
    );
  });

  it("re-anchoring the age adds at most (1 - 0.5^(d/365)) * |mu - mu0|", () => {
    const ys = [1.5, 2, 0.2, 1.1, 3, 0];
    const before = rateRole("F", MU0, recent(ys));
    for (const d of [7, 30, 180, 365, 1000]) {
      const f = ageWeight(d);
      const after = rateRole(
        "F",
        MU0,
        ys.map((y) => ({ w: f, y })),
      );
      expect(Math.abs(after.mu - before.mu)).toBeLessThanOrEqual(
        (1 - f) * Math.abs(before.mu - MU0) + 1e-12,
      );
    }
    expect((1 - ageWeight(7)) * 1).toBeLessThan(0.0135);
  });
});

describe("floor band", () => {
  it("20 scoreless games land on band -2 with u 0.30, and one point lifts it", () => {
    const r = rateRole("F", MU0, recent(Array(20).fill(0)));
    expect(fixed3(r.mu)).toBe(0.083);
    const level = levelOf(r, MU0);
    expect(level.band).toBe(-2);
    expect(fixed3(level.u)).toBe(0.298);

    // One point raises the rating at once; enough points leave the floor band.
    const one = rateRole("F", MU0, recent([...Array(19).fill(0), 1.0]));
    expect(one.mu).toBeGreaterThan(r.mu);
    const many = rateRole(
      "F",
      MU0,
      recent([...Array(12).fill(0), ...Array(8).fill(1.0)]),
    );
    expect(levelOf(many, MU0).band).toBeGreaterThan(-2);
  });

  it("a defence-first player is not singled out: every low scorer sits on the floor", () => {
    const rows: GameEvidence[] = [];
    for (let g = 0; g < 20; g++) {
      for (const id of ["a", "b", "c", "d", "e"]) {
        const scorer = id === "a" || id === "b";
        rows.push(
          row({
            gameId: `g${String(g).padStart(2, "0")}`,
            personId: id,
            day: g * 7,
            goals: scorer ? (g % 2) + 1 : 0,
          }),
        );
      }
    }
    const team = rateTeam(rows);
    const band = (id: string) =>
      team.people.find((p) => p.personId === id)?.level.band;
    expect(band("c")).toBe(-2);
    expect(band("d")).toBe(-2);
    expect(band("e")).toBe(-2);
    expect(band("a")).toBeGreaterThan(-2);
  });

  it("bands clamp at the ends and never come out as negative zero", () => {
    expect(
      levelOf(rateRole("F", MU0, recent(Array(30).fill(3))), MU0).band,
    ).toBe(2);
    const level = levelOf({ mu: MU0 - 0.01, nEff: 5, sigma: 0.1 }, MU0);
    expect(Object.is(level.band, 0)).toBe(true);
    expect(BAND_WIDTH).toEqual({ F: 0.24, D: 0.135 });
  });
});

describe("no evidence", () => {
  it("is either level with wide uncertainty", () => {
    expect(NO_EVIDENCE).toEqual({ band: 0, u: Number.POSITIVE_INFINITY });
    expect(levelOf(rateRole("D", 0.35, []), 0.35).u).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("less than one effective game is still no usable stats", () => {
    const r = rateRole("F", MU0, [{ w: 0.9, y: 3 }]);
    expect(levelOf(r, MU0)).toEqual(NO_EVIDENCE);
  });

  it("an empty team has baselines only", () => {
    const team = rateTeam([]);
    expect(team.people).toEqual([]);
    expect(team.mu0).toEqual({ F: 0.3, D: 0.21 });
  });
});

describe("decay", () => {
  it("never weighs a game above 1 when the anchor day is earlier than the game", () => {
    expect(ageWeight(-30)).toBe(1);
    const team = rateTeam([row({ day: 10, goals: 1 })], 0);
    expect(team.people[0]?.nEff).toBe(1);
    const pairs = pairScores(
      [
        {
          gameId: "g1",
          day: 10,
          units: [
            {
              type: "F",
              members: [
                { personId: "a", present: true },
                { personId: "b", present: true },
              ],
            },
          ],
          goals: [],
        },
      ],
      "played",
      0,
    );
    expect(pairs[0]?.together).toBe(1);
  });

  it("halves each year and drops a long absence to no usable stats", () => {
    expect(ageWeight(0)).toBe(1);
    expect(ageWeight(365)).toBeCloseTo(0.5, 12);
    expect(ageWeight(730)).toBeCloseTo(0.25, 12);

    const fresh = row({ goals: 2 });
    const rows: GameEvidence[] = [
      fresh,
      row({ gameId: "g0", day: -1500, goals: 2 }),
      row({ gameId: "g0", personId: "other", day: 0, goals: 0 }),
    ];
    const team = rateTeam(rows);
    const p1 = team.people.find((p) => p.personId === "p1");
    expect(p1?.nEff).toBeCloseTo(1 + ageWeight(1500), 10);

    const old = rateTeam([
      row({ gameId: "g1", day: -2000, goals: 2 }),
      row({ gameId: "g2", personId: "other", day: 0 }),
    ]);
    const stale = old.people.find((p) => p.personId === "p1");
    expect(stale?.nEff).toBeLessThan(1);
    expect(stale?.level).toEqual(NO_EVIDENCE);
  });

  it("an explicit latest day re-anchors the age", () => {
    const rows = [row({ day: 0, goals: 1 })];
    const a = rateTeam(rows, 0).people[0];
    const b = rateTeam(rows, 365).people[0];
    expect(a?.nEff).toBe(1);
    expect(b?.nEff).toBeCloseTo(0.5, 12);
  });
});

describe("linemate correction in a team recompute", () => {
  const sheet = (mateGoals: number, withMates: boolean) => {
    const rows: GameEvidence[] = [];
    for (let g = 0; g < 8; g++) {
      const id = `g${g}`;
      const mates = (other: string) => (withMates ? [other] : []);
      rows.push(
        row({ gameId: id, personId: "x", goals: 1, mates: mates("m"), day: g }),
      );
      rows.push(
        row({
          gameId: id,
          personId: "m",
          goals: mateGoals,
          mates: mates("x"),
          day: g,
        }),
      );
      rows.push(row({ gameId: id, personId: "z", goals: 0, day: g }));
    }
    return rows;
  };
  const muOfX = (rows: GameEvidence[]) =>
    rateTeam(rows).people.find((p) => p.personId === "x")?.mu ?? Number.NaN;

  it("stronger linemates lower a score, weaker ones raise it", () => {
    expect(muOfX(sheet(3, true))).toBeLessThan(muOfX(sheet(3, false)));
    expect(muOfX(sheet(0, true))).toBeGreaterThan(muOfX(sheet(0, false)));
  });
});

describe("determinism", () => {
  const rows: GameEvidence[] = [];
  for (let g = 0; g < 10; g++) {
    for (const [i, id] of ["a", "b", "c", "d"].entries()) {
      rows.push(
        row({
          gameId: `g${g}`,
          personId: id,
          day: g * 5,
          role: i === 3 ? "D" : "F",
          goals: (g + i) % 3,
          assists: (g * i) % 2,
          pim: (g + i) % 5,
          mates: id === "a" ? ["b", "c"] : id === "b" ? ["a"] : [],
        }),
      );
    }
  }

  it("does not depend on input row order", () => {
    const shuffled = [...rows].reverse();
    shuffled.sort(
      (x, y) =>
        ((x.day * 7919 + x.personId.charCodeAt(0)) % 13) -
        ((y.day * 7919 + y.personId.charCodeAt(0)) % 13),
    );
    expect(rateTeam(shuffled)).toEqual(rateTeam(rows));
  });

  it("is repeatable", () => {
    expect(rateTeam(rows)).toEqual(rateTeam(rows));
  });
});

describe("pair scores", () => {
  const unit = (ids: string[], present = ids) => ({
    type: "F" as const,
    members: ids.map((personId) => ({
      personId,
      present: present.includes(personId),
    })),
  });
  const games: PairGame[] = [0, 1, 2, 3].map((g) => ({
    gameId: `g${g}`,
    day: g,
    units: [unit(["a", "b", "c"])],
    goals: g < 2 ? [{ emptyNet: false, credited: ["a", "b"] }] : [],
  }));

  it("keys sort the pair", () => {
    expect(pairKey("F", "b", "a")).toBe("F:a|b");
  });

  it("formula: familiarity saturates and production is capped", () => {
    expect(pairScore(0, 0, 0)).toBe(0);
    expect(pairScore(4, 4, 0)).toBeCloseTo(0.6 * (1 - Math.exp(-1)), 12);
    expect(pairScore(1000, 1000, 1000)).toBeLessThanOrEqual(0.75);
    expect(pairScore(4, 4, 100)).toBeCloseTo(
      0.6 * (1 - Math.exp(-1)) + 0.15,
      12,
    );
  });

  it("'played' counts games together; 'scored' only games with a shared goal", () => {
    expect(WORKING_LINES).toBe("played");
    const played = pairScores(games, "played");
    const scored = pairScores(games, "scored");
    const find = (list: typeof played, a: string, b: string) =>
      list.find((p) => p.personId === a && p.partnerId === b);
    const pa = find(played, "a", "b");
    const pb = find(played, "a", "c");
    const sa = find(scored, "a", "b");
    const sb = find(scored, "a", "c");
    expect(pa?.together).toBeCloseTo(sa?.together ?? -1, 12);
    expect(pa?.score).toBeGreaterThan(sa?.score ?? 99);
    expect(pb?.score).toBeGreaterThan(0);
    expect(sb?.score).toBe(0);
    expect(find(played, "a", "b")?.score).toBeGreaterThan(pb?.score ?? 99);
  });

  it("defaults to the exported switch", () => {
    expect(pairScores(games)).toEqual(pairScores(games, WORKING_LINES));
  });

  it("absent members and empty-net goals do not count; no goals means no production", () => {
    const g: PairGame = {
      gameId: "g",
      day: 0,
      units: [unit(["a", "b", "c"], ["a", "b"])],
      goals: [{ emptyNet: true, credited: ["a", "b"] }],
    };
    const [only] = pairScores([g], "played");
    expect(pairScores([g], "played")).toHaveLength(1);
    expect(only?.personId).toBe("a");
    expect(only?.score).toBeCloseTo(pairScore(1, 1, 0), 12);
  });

  it("drops pairs below the minimum together after decay", () => {
    const old: PairGame = {
      gameId: "o",
      day: 0,
      units: [unit(["a", "b"])],
      goals: [],
    };
    const now: PairGame = { gameId: "n", day: 1000, units: [], goals: [] };
    expect(pairScores([old, now], "played")).toEqual([]);
  });

  it("does not depend on input order", () => {
    expect(pairScores([...games].reverse())).toEqual(pairScores(games));
  });
});

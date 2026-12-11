import { describe, expect, it } from "vitest";
import {
  type EvaluatePenalty,
  evaluateDiscipline,
  type PenaltyClass,
  type RuleValues,
} from "../src/team/evaluate";
import { khlPenaltyClass } from "../src/team/league/sources/khl/penalty-class";

/** What the KHL guidelines seed (design 18.4), with the two values no document gives left unset. */
const KHL: RuleValues = {
  limit: {
    limit: 3,
    misconduct: 1,
    doubleMinor: 2,
    penaltyShot: 1,
    benchMinor: 0,
  },
  ladder: {
    steps: [
      { occurrence: 3, games: 1 },
      { occurrence: 4, games: 2 },
      { occurrence: 5, games: 4 },
      { occurrence: 6, games: 8 },
    ],
    committeeFrom: 7,
  },
  majorMinimum: 2,
  secondMajorMinimum: 4,
  thirdMajorMinimum: 20,
  gameMisconductGames: 1,
  match: { games: 1, openEnded: true },
  windowMonths: 12,
  countGameMisconductWithMajor: null,
  countMatch: null,
  ineligible: [
    { occurrence: 1, captainGamesMin: 2 },
    { occurrence: 2, captainGamesMin: 10 },
    { occurrence: 3, captainGamesMin: null },
  ],
};

let n = 0;
const pen = (
  game: string,
  date: string,
  cls: PenaltyClass,
  extra: Partial<EvaluatePenalty> = {},
): EvaluatePenalty => ({
  id: `pen-${n++}`,
  gameId: game,
  teamId: "t1",
  localDate: date,
  startsAt: Date.parse(`${date}T18:00:00Z`) / 1000,
  seq: n,
  class: cls,
  source: "league",
  ...extra,
});
const run = (
  penalties: EvaluatePenalty[],
  values: Partial<RuleValues> = {},
  forfeits: Parameters<typeof evaluateDiscipline>[0]["forfeits"] = [],
) =>
  evaluateDiscipline({
    personId: "p1",
    penalties,
    forfeits,
    values: () => ({ ...KHL, ...values }),
  }).events;
const three = (events: ReturnType<typeof run>) =>
  events.filter((e) => e.kind === "three-penalty");

describe("evaluator counting", () => {
  const cases: [string, PenaltyClass[], boolean][] = [
    ["three minors", ["minor", "minor", "minor"], true],
    ["two minors", ["minor", "minor"], false],
    ["a double minor and a minor", ["double", "minor"], true],
    ["a double minor alone", ["double"], false],
    ["a misconduct and two minors", ["misconduct", "minor", "minor"], true],
    ["a penalty shot and two minors", ["shot", "minor", "minor"], true],
    ["a bench minor counts none", ["bench", "minor", "minor"], false],
    ["a major counts one", ["major", "minor", "minor"], true],
    ["unknown counts none", ["unknown", "minor", "minor"], false],
  ];
  for (const [name, classes, expected] of cases)
    it(name, () => {
      const events = run(classes.map((c) => pen("g1", "2030-01-05", c)));
      expect(three(events).length > 0).toBe(expected);
    });

  it("a game misconduct alone is one event of its own, not a count", () => {
    const events = run([pen("g1", "2030-01-05", "game")]);
    expect(events.map((e) => [e.kind, e.minimum, e.leagueDecides])).toEqual([
      ["game-misconduct", 1, false],
    ]);
  });

  it("a game misconduct with a major is left to the league and is not its own event", () => {
    const events = run([
      pen("g1", "2030-01-05", "major"),
      pen("g1", "2030-01-05", "game"),
    ]);
    expect(events.map((e) => e.kind)).toEqual(["major"]);
  });

  it("an unset value only decides when counting it would reach the limit", () => {
    const certain = run([
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "match"),
    ]);
    const event = three(certain)[0];
    expect(event?.leagueDecides).toBe(true);
    // Set to count: the same game is certain.
    const set = run(
      [
        pen("g1", "2030-01-05", "minor"),
        pen("g1", "2030-01-05", "minor"),
        pen("g1", "2030-01-05", "match"),
      ],
      { countMatch: true },
    );
    expect(three(set)[0]?.leagueDecides).toBe(false);
    // Set not to count: no event at all.
    const off = run(
      [
        pen("g1", "2030-01-05", "minor"),
        pen("g1", "2030-01-05", "minor"),
        pen("g1", "2030-01-05", "match"),
      ],
      { countMatch: false },
    );
    expect(three(off)).toEqual([]);
    // Two minors and nothing unset: nothing is raised.
    expect(
      three(
        run([
          pen("g1", "2030-01-05", "minor"),
          pen("g1", "2030-01-05", "minor"),
        ]),
      ),
    ).toEqual([]);
  });

  it("an event that may not count does not raise the ordinal of a later one", () => {
    const maybe = [
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "match"),
    ];
    const sure = Array.from({ length: 3 }, () =>
      pen("g2", "2030-02-05", "minor"),
    );
    const events = three(run([...maybe, ...sure]));
    const second = events.find((e) => e.gameId === "g2");
    expect(second?.ordinal).toBe(1);
  });
});

describe("evaluator ladder", () => {
  const nth = (count: number) =>
    run(
      Array.from({ length: count }, (_, game) =>
        [0, 1, 2].map(() => pen(`g${game}`, `2030-0${game + 1}-05`, "minor")),
      ).flat(),
    ).filter((e) => e.kind === "three-penalty");
  const expected: [number, number | null, boolean][] = [
    [1, null, false],
    [2, null, false],
    [3, 1, false],
    [4, 2, false],
    [5, 4, false],
    [6, 8, false],
    [7, 8, true],
    [8, 8, true],
  ];
  for (const [ordinal, minimum, openEnded] of expected)
    it(`occurrence ${ordinal}`, () => {
      const events = run(
        Array.from({ length: ordinal }, (_, game) =>
          [0, 1, 2].map(() =>
            pen(`g${game}`, `2030-0${Math.min(game + 1, 9)}-05`, "minor"),
          ),
        ).flat(),
      ).filter((e) => e.kind === "three-penalty");
      const last = events.at(-1);
      expect(last?.ordinal).toBe(ordinal);
      expect([last?.minimum, last?.openEnded]).toEqual([minimum, openEnded]);
    });
  it("the first and second occurrence expect no suspension", () => {
    for (const event of nth(2)) expect(event.minimum).toBeNull();
  });
});

describe("evaluator window", () => {
  const game = (id: string, date: string) =>
    Array.from({ length: 3 }, () => pen(id, date, "minor"));
  it("an event exactly 12 months earlier is out of the window", () => {
    const events = three(
      run([...game("g1", "2029-03-10"), ...game("g2", "2030-03-10")]),
    );
    expect(events.map((e) => e.ordinal)).toEqual([1, 1]);
  });
  it("an event a day inside the window counts", () => {
    const events = three(
      run([...game("g1", "2029-03-11"), ...game("g2", "2030-03-10")]),
    );
    expect(events.map((e) => e.ordinal)).toEqual([1, 2]);
  });
  it("counts across 29 February", () => {
    const events = three(
      run([...game("g1", "2028-03-01"), ...game("g2", "2029-02-28")]),
    );
    expect(events.map((e) => e.ordinal)).toEqual([1, 2]);
  });
  it("counts across seasons and teams", () => {
    const events = three(
      run([
        ...game("g1", "2029-10-01"),
        ...game("g2", "2030-01-01").map((p) => ({ ...p, teamId: "t2" })),
      ]),
    );
    expect(events.map((e) => e.ordinal)).toEqual([1, 2]);
  });
  it("with no window set the league decides which occurrence it is", () => {
    const events = three(
      run([...game("g1", "2029-10-01"), ...game("g2", "2030-01-01")], {
        windowMonths: null,
      }),
    );
    expect(events.map((e) => e.leagueDecides)).toEqual([true, true]);
  });
  it("an earlier event that may not count leaves the later ones to the league", () => {
    const maybe = [
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "match"),
    ];
    const events = three(run([...maybe, ...game("g2", "2030-02-05")]));
    expect(events.map((e) => [e.gameId, e.leagueDecides])).toEqual([
      ["g1", true],
      ["g2", true],
    ]);
    // Counted by the window, not by the game before it: a later one out of the window is the league's no more.
    const far = three(run([...maybe, ...game("g3", "2031-06-05")]));
    expect(far.find((e) => e.gameId === "g3")?.leagueDecides).toBe(false);
  });
  it("with no window set every occurrence is the first", () => {
    const events = three(
      run([...game("g1", "2029-10-01"), ...game("g2", "2030-01-01")], {
        windowMonths: null,
      }),
    );
    expect(events.map((e) => e.ordinal)).toEqual([1, 1]);
  });
});

describe("evaluator majors, misconducts and matches", () => {
  const major = (id: string, date: string) => pen(id, date, "major");
  it("majors step 2, then 2 + 4, then 20 and are always the league's to decide", () => {
    const events = run([
      major("g1", "2030-01-05"),
      major("g2", "2030-02-05"),
      major("g3", "2030-03-05"),
      major("g4", "2030-04-05"),
    ]).filter((e) => e.kind === "major");
    expect(events.map((e) => [e.ordinal, e.minimum])).toEqual([
      [1, 2],
      [2, 6],
      [3, 20],
      [4, 20],
    ]);
    expect(events.every((e) => e.leagueDecides)).toBe(true);
  });
  it("two majors in one game are two events", () => {
    const events = run([major("g1", "2030-01-05"), major("g1", "2030-01-05")]);
    expect(events.filter((e) => e.kind === "major")).toHaveLength(2);
  });
  it("a match penalty is open-ended", () => {
    const [event] = run([pen("g1", "2030-01-05", "match")]).filter(
      (e) => e.kind === "match",
    );
    expect([event?.minimum, event?.openEnded, event?.leagueDecides]).toEqual([
      1,
      true,
      true,
    ]);
  });
  it("awaits the ruling when a match minimum applies only if a suspension is imposed", () => {
    const event = run([pen("g1", "2030-01-05", "match")], {
      match: { games: 1, openEnded: true, ifSuspended: true },
    }).find((entry) => entry.kind === "match");
    expect(event).toMatchObject({
      minimum: null,
      openEnded: true,
      leagueDecides: true,
    });
  });
  it("an unset minimum leaves a null minimum, never a guess", () => {
    const [event] = run([major("g1", "2030-01-05")], { majorMinimum: null });
    expect(event?.minimum).toBeNull();
  });
});

describe("evaluator ineligible forfeits", () => {
  it("follows the ladder by the forfeit's place in the season", () => {
    const events = run(
      [],
      {},
      [1, 2, 3, 4].map((ordinalInSeason) => ({
        gameId: `f${ordinalInSeason}`,
        teamId: "t1",
        localDate: "2030-01-05",
        ordinalInSeason,
      })),
    ).filter((e) => e.kind === "ineligible-forfeit");
    expect(events.map((e) => [e.ordinal, e.minimum, e.openEnded])).toEqual([
      [1, 2, false],
      [2, 10, false],
      [3, 10, true],
      [4, 10, true],
    ]);
  });
  it("with no ladder there is no minimum", () => {
    const [event] = run([], { ineligible: null }, [
      {
        gameId: "f1",
        teamId: "t1",
        localDate: "2030-01-05",
        ordinalInSeason: 1,
      },
    ]);
    expect(event?.minimum).toBeNull();
  });
});

describe("evaluator purity", () => {
  it("gives the same events for the same input in any order", () => {
    const rows = [
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "minor"),
      pen("g1", "2030-01-05", "double"),
      pen("g2", "2030-02-05", "major"),
      pen("g3", "2030-03-05", "game"),
    ];
    const a = run(rows);
    const b = run([...rows].reverse());
    expect(b).toEqual(a);
    expect(run(rows)).toEqual(a);
  });
  it("names a major by its place among the person's majors in the game, not by the page", () => {
    const rows = [
      pen("g1", "2030-01-05", "minor", { seq: 1 }),
      pen("g1", "2030-01-05", "major", { seq: 2 }),
      pen("g1", "2030-01-05", "major", { seq: 9 }),
    ];
    const majors = (list: typeof rows) =>
      run(list)
        .filter((e) => e.kind === "major")
        .map((e) => e.id);
    const ids = majors(rows);
    expect(ids).toEqual(["major:g1:p1:1", "major:g1:p1:2"]);
    const shifted = majors(rows.map((r) => ({ ...r, seq: (r.seq ?? 0) + 5 })));
    expect(shifted).toEqual(ids);
  });
  it("names an event by kind, game and person", () => {
    const [event] = three(
      run(Array.from({ length: 3 }, () => pen("g1", "2030-01-05", "minor"))),
    );
    expect(event?.id).toBe("three-penalty:g1:p1");
  });
});

describe("khl penalty classes", () => {
  const cases: [string, number | null, boolean, PenaltyClass][] = [
    ["Tripping", 120, true, "minor"],
    ["Hooking", 180, true, "minor"],
    ["Roughing - double minor", 240, true, "double"],
    ["High sticking, double minor", 360, true, "double"],
    ["Fighting", 300, true, "major"],
    ["Major - boarding", 420, true, "major"],
    ["Misconduct", 600, true, "misconduct"],
    ["Game misconduct", 600, true, "game"],
    ["Match penalty", 300, true, "match"],
    ["Penalty shot", null, true, "shot"],
    ["Too many men on the ice", 120, false, "bench"],
    ["Bench minor - delay of game", 120, true, "bench"],
    ["Something new", 480, true, "unknown"],
    ["Something new", null, true, "unknown"],
  ];
  for (const [infraction, seconds, player, expected] of cases)
    it(`${infraction} (${seconds ?? "none"}) is ${expected}`, () => {
      expect(khlPenaltyClass({ infraction, seconds, player })).toBe(expected);
    });
});

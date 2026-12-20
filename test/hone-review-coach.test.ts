import { describe, expect, it } from "vitest";
import { overallReview } from "../src/team/coaching/review-coach";
import {
  type EvidenceGame,
  type Finding,
  type Metric,
  topics,
} from "../src/team/coaching/topics";
import type { Recap } from "../src/team/coaching/view";
import { filmDrill, filmPlan } from "../src/team/film-plan";

type Sample = [hits: number, seen: number, unclear?: number];
function finding(
  key: Metric,
  samples: Sample[],
  session?: EvidenceGame["session"],
): Finding {
  const games = samples.map(([hits, seen, unclear = 0], i) => ({
    id: `date${i}`,
    title: "Blades",
    at: 1700000000 - i * 604800,
    session,
    hits,
    seen,
    unclear,
    clips: [],
  }));
  return {
    key,
    games,
    hits: games.reduce((n, g) => n + g.hits, 0),
    seen: games.reduce((n, g) => n + g.seen, 0),
    unclear: games.reduce((n, g) => n + g.unclear, 0),
  };
}
const rise: Sample[] = [
  [4, 5],
  [5, 5],
  [2, 5],
  [1, 5],
];
const fall = [...rise].reverse();
function report(at: number, overrides: Partial<Recap> = {}): Recap {
  const raw = {
    personId: "me",
    gameId: `film${at}`,
    startsAt: at,
    title: "Scrimmage",
    kind: "scrimmage",
    name: "Kim",
    role: "skater" as const,
    number: 0,
    shifts: 2,
    seconds: 90,
    longest: 50,
    goalsFor: 1,
    goalsAgainst: 0,
    partners: [],
    url: "",
    official: null,
    ...overrides,
  };
  const plan = filmPlan([raw]);
  return { ...raw, plan, drill: filmDrill(plan) };
}

describe("Overall player review", () => {
  it("checks the most recent comparable plays in time order and pairs progress with a single adjustment", () => {
    const entry = finding("onTime", rise);
    entry.games.reverse();
    const touch = finding("touch", fall);
    const result = overallReview(
      [touch, entry, finding("hold", rise)],
      [],
    ).advice;
    expect(result?.notes.map((n) => n.heading)).toEqual([
      "Progress",
      "What to watch",
    ]);
    expect(result?.notes[0]?.text).toMatch(
      /9 of 10 entries.+last 2 reviewed games.+up from 3 of 10/,
    );
    expect(result?.notes[1]?.text).toMatch(
      /3 of 10 wall passes.+down from 9 of 10/,
    );
    expect(result?.drill).toBe(topics.touch.drill);
    expect(result?.next).toBe(topics.touch.action);
    expect(result?.goalie).toBe(false);
  });
  it("includes an exact 15 percentage point change, without rounding smaller gains up", () => {
    const result = (hits: number) =>
      overallReview(
        [
          finding("touch", [
            [6, 10],
            [6, 10],
            [5, 10],
            [hits, 10],
          ]),
        ],
        [],
      ).advice?.notes[0]?.heading;
    expect(result(4)).toBe("Progress");
    expect(result(5)).not.toBe("Progress");
  });
  it("pools chances rather than averaging percentages, never using unclear plays as attempts", () => {
    const x = finding("support", [
      [2, 2],
      [7, 10, 1],
      [1, 4],
      [1, 7, 1],
    ]);
    const result = overallReview([x], []).advice;
    expect(result?.notes[0]?.text).toMatch(/9 of 12.+up from 2 of 11/);
  });
  it.each(["offside", "ownClear"] as const)(
    "reads a reduction in %s as progress without declaring a penalty",
    (key) => {
      const { advice } = overallReview([finding(key, fall)], []);
      expect(advice?.notes[0]?.heading).toBe("Progress");
      expect(advice?.notes[0]?.text).toContain("down from 9 of 10");
      expect(advice?.notes[0]?.text).not.toMatch(/penalty|called|whistle/);
      expect(
        overallReview([finding(key, rise)], []).advice?.notes[0]?.heading,
      ).toBe("What to watch");
    },
  );
  it("keeps net work, skater decisions and different settings separate", () => {
    const game = finding("goalieSet", rise);
    const practice = finding("goalieSet", fall, "practice");
    game.games.unshift(
      ...practice.games.map((g) => ({ ...g, id: `ice${g.id}`, at: g.at + 5 })),
    );
    const { advice } = overallReview(
      [game, finding("touch", fall), finding("hold", fall, "scrimmage")],
      [],
    );
    expect(advice?.goalie).toBe(true);
    expect(advice?.notes).toHaveLength(1);
    expect(advice?.notes[0]?.text).toMatch(/9 of 10 shots.+up from 3 of 10/);
    expect(advice?.next).toEqual(topics.goalieSet.action);
    expect(advice?.drill).toEqual(topics.goalieSet.drill);
    expect(overallReview([practice], []).advice?.notes[0]?.text).toContain(
      "reviewed practices",
    );
  });
  it("describes small samples, noisy results and outliers without a direction", () => {
    for (const samples of [
      [[1, 1]],
      [
        [2, 3],
        [2, 3],
        [0, 4],
      ],
      [
        [2, 2],
        [2, 2],
        [0, 2],
        [0, 2],
      ],
      [
        [9, 9],
        [0, 3],
        [1, 4],
        [0, 4],
      ],
      [
        [4, 5, 9],
        [4, 5, 9],
        [2, 5],
        [1, 5],
      ],
      [
        [9, 10],
        [9, 10],
        [8, 10],
        [8, 10],
      ],
    ] satisfies Sample[][]) {
      const { advice } = overallReview([finding("touch", samples)], []);
      expect(advice?.next).toBe(topics.touch.action);
      expect(JSON.stringify(advice)).not.toMatch(/Progress|up from|down from/);
    }
    expect(overallReview([], []).advice).toBeUndefined();
    expect(
      overallReview([finding("touch", [[0, 0, 4]])], []).advice,
    ).toBeUndefined();
  });
  it("keeps wholly unclear dates in the reliability check, separate from the counts", () => {
    const sample = finding("touch", [
      [4, 5],
      [0, 0, 20],
      [4, 5],
      [1, 5],
      [0, 5],
    ]);
    const note = overallReview([sample], []).advice?.notes[0];
    expect(note?.text).toMatch(/9 of 20 wall passes.+across 4 games/);
    expect(note?.text).not.toMatch(/up from|down from/);
  });
  it("labels different dates for two comparisons rather than implying the same periods", () => {
    const entry = finding("onTime", rise);
    const touch = finding("touch", fall);
    touch.games.forEach((g) => {
      g.id += "next";
      g.at += 300;
    });
    const notes = overallReview([entry, touch], []).advice?.notes;
    expect(notes?.[1]?.text).toContain("last 2 reviewed games");
  });
  it("formats cumulative ice time in hours once the sessions add up", () => {
    const { groups } = overallReview(
      [],
      [report(2, { seconds: 1950 }), report(1, { seconds: 1681 })],
    );
    expect(groups[0]?.ice).toBe("1:00:31");
  });
  it("uses a single play as a prompt and rejects repeated dates as new evidence", () => {
    const one = finding("touch", [[0, 1]]);
    const two = finding("touch", [
      [4, 4],
      [0, 4],
    ]);
    two.games.push(...two.games);
    expect(overallReview([one], []).advice?.notes[0]?.text).toMatch(/\?$/);
    expect(overallReview([two], []).advice?.notes[0]?.text).toContain("4 of 8");
  });
  it("counts one report per game and weights shifts by time, keeping net, practice and game time apart", () => {
    const latest = report(5, {
      seconds: 120,
      shifts: 3,
      defensive: 54,
      offensive: 22,
      located: 86,
    });
    const first = report(1, {
      seconds: 140,
      shifts: 2,
      defensive: 60,
      offensive: 10,
      located: 89,
    });
    const { advice, groups } = overallReview(
      [],
      [
        first,
        report(2, { kind: "practice" }),
        latest,
        latest,
        report(3, { role: "goalie", shifts: 12 }),
        report(4, { kind: "game" }),
        report(0, { kind: "playoff" }),
      ],
    );
    expect(groups).toMatchObject([
      { games: 2, unit: "scrimmage", ice: "4:20", shifts: 5, average: "0:52" },
      { games: 2, unit: "game", ice: "3:00", shifts: 4 },
      { games: 1, goalie: true, shifts: 0, ice: "1:30" },
      { games: 1, unit: "practice", ice: "1:30" },
    ]);
    expect(advice?.notes[0]?.text).toContain("both scrimmages");
    expect(advice?.next).toBe(latest.plan.during);
    expect(advice?.drill).toBe(latest.drill);
    const light = report(1, { located: 30, defensive: 78, offensive: 11 });
    expect(
      overallReview([], [latest, light]).advice?.notes[0]?.text,
    ).not.toContain("your end");
  });
  it("describes shift duration with no performance judgment and skips comparisons for estimated boundaries", () => {
    const reports = [
      report(1),
      report(2),
      report(3, { seconds: 210 }),
      report(4, { seconds: 170 }),
    ];
    const compare = overallReview([], reports).advice;
    expect(compare?.notes[0]?.text).toContain("1:35");
    expect(compare?.notes[0]?.text).toContain("0:45");
    expect(compare?.notes[0]?.heading).toBe("Shift length");
    expect(JSON.stringify(compare)).not.toMatch(
      /change options|Progress|late change/,
    );
    reports.push(report(5, { estimatedEdges: 1 }));
    expect(overallReview([], reports).advice?.notes[0]?.text).not.toContain(
      "averaged",
    );
  });
  it("never treats time in net, shots against the team or team goals as a save rate", () => {
    const rows = [
      report(2, { role: "goalie", goalsAgainst: 10 }),
      report(1, { role: "goalie", goalsAgainst: 1 }),
    ];
    const { advice } = overallReview([], rows);
    expect(advice?.notes[0]?.text).toContain("3:00 in net");
    expect(JSON.stringify(advice)).not.toMatch(
      /shifts|goals against|save percentage|Progress|10 of/,
    );
  });
});

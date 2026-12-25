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
  it("pairs what’s working with a single adjustment, in the latest setting", () => {
    const steady: Sample[] = [
      [5, 5],
      [4, 5],
    ];
    const result = overallReview(
      [finding("touch", fall), finding("onTime", steady)],
      [],
    ).advice;
    expect(result?.notes).toEqual([
      {
        heading: "What’s working",
        text: "You waited for the puck to cross the blue line on 9 of 10 entries across 2 games.",
      },
      {
        heading: "What to watch",
        text: "You kept 12 of 20 wall passes close on your first touch across 4 games. Can you see the inside lane before the pass reaches the wall?",
      },
    ]);
    expect(result?.drill).toBe(topics.touch.drill);
    expect(result?.next).toBe(topics.touch.action);
    expect(result?.goalie).toBe(false);
  });
  it.each([rise, fall])(
    "counts every game together, whichever way the later ones went",
    (...samples: Sample[]) => {
      expect(
        overallReview([finding("onTime", samples)], []).advice?.notes,
      ).toEqual([
        {
          heading: "What to watch",
          text: "You waited for the puck to cross the blue line on 12 of 20 entries across 4 games. When the carrier slows at the line, can you stay in stride without crossing early?",
        },
      ]);
    },
  );
  it("pools chances rather than averaging percentages, never using unclear plays as attempts", () => {
    const x = finding("support", [
      [2, 2],
      [7, 10, 1],
      [1, 4],
      [1, 7, 1],
    ]);
    const result = overallReview([x], []).advice;
    expect(result?.notes[0]?.text).toMatch(
      /11 of 23 retrievals across 4 games/,
    );
  });
  it.each(["offside", "ownClear"] as const)(
    "counts %s plays without declaring a penalty",
    (key) => {
      for (const samples of [rise, fall]) {
        const { advice } = overallReview([finding(key, samples)], []);
        expect(advice?.notes[0]?.heading).toBe("What to watch");
        expect(advice?.notes[0]?.text).toMatch(/12 of 20 .+ across 4 games\./);
        expect(advice?.notes[0]?.text).not.toMatch(/penalty|called|whistle/);
      }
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
    expect(advice?.notes[0]?.text).toMatch(/12 of 20 shots across 4 games/);
    expect(advice?.next).toEqual(topics.goalieSet.action);
    expect(advice?.drill).toEqual(topics.goalieSet.drill);
    expect(overallReview([practice], []).advice?.notes[0]?.text).toContain(
      "across 4 practices",
    );
  });
  it("never says a player changed, got better or got worse", () => {
    for (const samples of [
      rise,
      fall,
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
      expect(JSON.stringify(advice)).not.toMatch(
        /Progress|up from|down from|previous/,
      );
    }
    expect(overallReview([], []).advice).toBeUndefined();
    expect(
      overallReview([finding("touch", [[0, 0, 4]])], []).advice,
    ).toBeUndefined();
  });
  it("adds no count for a wholly unclear date", () => {
    const sample = finding("touch", [
      [4, 5],
      [0, 0, 20],
      [4, 5],
      [1, 5],
      [0, 5],
    ]);
    const note = overallReview([sample], []).advice?.notes[0];
    expect(note?.text).toMatch(/9 of 20 wall passes.+across 4 games/);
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
  it("states one average shift length, never two periods, and skips it for estimated boundaries", () => {
    const reports = [
      report(1),
      report(2),
      report(3, { seconds: 210 }),
      report(4, { seconds: 170 }),
    ];
    const { advice } = overallReview([], reports);
    expect(advice?.notes).toEqual([
      {
        heading: "On the ice",
        text: `Your shifts averaged 1:10 across 4 scrimmages. ${reports[3]?.plan.after}`,
      },
    ]);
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

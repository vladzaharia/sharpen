import { describe, expect, it } from "vitest";
import { validFilmDetail } from "../src/team/film-detail";
import { comparableFilm, filmFacts } from "../src/team/film-facts";
import { filmDrill, filmPlan } from "../src/team/film-plan";
import type { Review } from "../src/team/film-types";

const sample: Review = {
  startsAt: 10,
  kind: "scrimmage",
  personId: "p",
  gameId: "recent",
  role: "skater",
  number: 8,
  seconds: 245,
  shifts: 2,
  longest: 176,
  shiftSeconds: [69, 176],
  estimatedEdges: 1,
  neutral: 52,
  offensive: 22,
  defensive: 26,
  located: 74,
  goalsFor: 0,
  goalsAgainst: 0,
  partners: [
    { number: 3, seconds: 222 },
    { number: 1, seconds: 222 },
  ],
  url: "https://skyblue-hockey.pages.dev/2030-01-01/8/",
};
const stats = (values: Partial<Review>) => filmFacts({ ...sample, ...values });

describe("private jersey reports", () => {
  it("shows source measurements, not inferred neutral time or chemistry", () => {
    const facts = stats({});
    expect(facts).toMatchObject({
      ice: "4:05",
      average: "2:03",
      longest: "2:56",
      source: sample.url,
    });
    expect(facts.overlaps.map((p) => [p.number, p.time])).toEqual([
      [1, "3:42"],
      [3, "3:42"],
    ]);
    expect(facts.overlaps[0]?.percent).toBeCloseTo(90.612);
    expect(sample.partners.map((p) => p.number)).toEqual([3, 1]);
    expect(stats({ neutral: undefined, defensive: 0 }).zones).toEqual([
      { label: "Offensive", percent: 22 },
      { label: "Defensive", percent: 0 },
    ]);
    expect(
      stats({
        partners: [
          { number: 8, seconds: 1 },
          { number: 18, seconds: 0 },
          { number: 7, seconds: 246 },
        ],
      }).overlaps,
    ).toEqual([]);
  });
  it("keeps goalie reports free of shift and skater assumptions", () => {
    expect(stats({ role: "goalie" })).toEqual({
      ice: "4:05",
      zones: [],
      overlaps: [],
    });
    expect(stats({ shifts: 1 }).average).toBeUndefined();
  });
  it.each([
    "",
    `${sample.url}?team=other`,
    sample.url.replace("/8/", "/3/"),
    sample.url.replace("01-01", "02-30"),
    sample.url.replace("https:", "http:"),
    sample.url.replace(".dev/", ".dev.example/"),
  ])("does not forward a modified or mismatched report address (%s)", (url) =>
    expect(stats({ url }).source).toBeUndefined(),
  );
  it("retains the published shift total despite one second of independent rounding", () => {
    for (const seconds of [244, 245, 246])
      expect(validFilmDetail({ ...sample, seconds })).toBe(true);
    for (const change of [
      { seconds: 240 },
      { longest: 177 },
      { shiftSeconds: [222] },
      { shiftSeconds: [69, 176.2] },
      { shiftSeconds: [null, 176] },
      { shiftSeconds: [69, 176, 0] },
      { neutral: 50 },
      { neutral: 54 },
      { estimatedEdges: 5 },
      { estimatedEdges: -1 },
      { located: 0 },
      { located: -1 },
      { located: 111 },
      { role: "goalie" },
    ])
      expect(validFilmDetail({ ...sample, ...change } as Review)).toBe(false);
  });
  it.each(["practice", "scrimmage"])(
    "does not coach shorter changes from repeated %s rotations",
    (kind) => {
      const r = { ...sample, kind, estimatedEdges: undefined };
      const plan = filmPlan([r, { ...r, gameId: "older" }]);
      expect(plan.strength).toContain("3:42 with #1");
      expect(filmDrill(plan)).toBe(2);
      expect(plan.during).not.toMatch(/change|bench/i);
      expect(
        filmDrill(
          filmPlan([{ ...r, located: 39, offensive: 75, defensive: 1 }]),
        ),
      ).toBe(2);
      expect(
        filmDrill(
          filmPlan([{ ...r, located: 69, offensive: 75, defensive: 1 }]),
        ),
      ).toBe(6);
    },
  );
  it("limits change suggestions to game shifts with usable timing and same-role evidence", () => {
    const game = {
      ...sample,
      kind: "game",
      offensive: 1,
      defensive: 47,
      estimatedEdges: undefined,
    };
    expect(comparableFilm(game, { ...sample, kind: "playoff" })).toBe(true);
    for (const older of [
      sample,
      { ...game, role: "goalie" as const },
      { ...game, personId: "other" },
      { ...game, kind: "practice" },
    ]) {
      expect(comparableFilm(game, older)).toBe(false);
      expect(filmDrill(filmPlan([game, older]))).toBe(1);
    }
    expect(
      filmDrill(
        filmPlan([game, { ...game, kind: "playoff", gameId: "before" }]),
      ),
    ).toBe(38);
    expect(filmDrill(filmPlan([{ ...sample, kind: "game" }]))).toBe(2);
  });
});

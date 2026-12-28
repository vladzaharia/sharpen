import { describe, expect, it } from "vitest";
import { SCOUT_FIGURES } from "../src/copy";
import type { Clock, Tally } from "../src/team/coaching/record/form";
import { type ScoutRecord, scout } from "../src/team/coaching/record/scout";
import list from "../src/team/coaching/record/stats.json";

// A period of ten minutes in which side a defends the left end, eight faceoffs, one in each half minute.
const clock: Clock = {
  periods: [{ from: 0, to: 5999, left: "a" }],
  stops: [0, 1, 2, 4, 4, 7, 8, 8].map((dot, i) => ({
    from: 600 * i + 500,
    to: 600 * i + 549,
    dot,
    why: null,
    sure: 90,
  })),
};
const keys = ["shift", "length", "width", "gap", "play"];
const key = (name: string) => keys.indexOf(name);
const steps = (at: number, n: number) =>
  Array.from({ length: 16 }, (_, i) => (i === at ? n : 0));

/** What one side was counted: its team rows. */
const team = (shift: number): Pick<Tally, "rows" | "bins"> => ({
  rows: [[shift, 1, key("play"), 3000, 4000]],
  bins: [
    [shift, 1, key("shift"), steps(5, 30)],
    ...["length", "width", "gap"].map((name): Tally["bins"][number] => [
      shift,
      1,
      key(name),
      steps(4, 1000),
    ]),
  ],
});
/** Rows of the shifts of single players, with figures that stand out. */
const players: Pick<Tally, "rows" | "bins"> = {
  rows: keys.map((_, k): Tally["rows"][number] => [77, 1, k, 91_000, 93_000]),
  bins: keys.map((_, k): Tally["bins"][number] => [77, 1, k, steps(15, 9999)]),
};
const tally = (...parts: Pick<Tally, "rows" | "bins">[]): Tally => ({
  list: list.version,
  keys,
  rows: parts.flatMap((p) => p.rows),
  bins: parts.flatMap((p) => p.bins),
});
const game: ScoutRecord = { tally: tally(team(0), players), clock };
const figures = (of: ScoutRecord, side: "a" | "b" = "a") =>
  scout([{ ...of, side }]);
const values = (of: ScoutRecord, side: "a" | "b" = "a") =>
  Object.fromEntries(figures(of, side).map((f) => [f.id, f.value]));

describe("the figures of a whole team", () => {
  it("answers each figure in numbers, with the minutes it rests on", () => {
    const rows = figures(game);
    expect(rows.map((f) => f.id)).toEqual(Object.keys(SCOUT_FIGURES));
    for (const f of rows) {
      expect(Object.keys(f)).toEqual(["id", "value", "minutes"]);
      expect(f.minutes).toBeGreaterThan(0);
    }
    expect(values(game)).toMatchObject({
      shift: 48,
      // Against them: their end of the ice is our attacking one.
      faceoffs: [0.25, 0.38, 0.38],
    });
  });

  it("turns the zones around for our own team and for the other side", () => {
    expect(scout([{ ...game, side: "a" }], true).at(-1)?.value).toEqual([
      0.38, 0.38, 0.25,
    ]);
    const other = { ...game, tally: tally(team(-1), players) };
    expect(values(other, "b")).toMatchObject({
      faceoffs: [0.38, 0.38, 0.25],
      shift: 48,
    });
    expect(values(other, "a").shift).toBeUndefined();
  });

  it("holds nothing of one player", () => {
    const answer = figures(game);
    // With the shifts of players gone it is the same.
    expect(figures({ ...game, tally: tally(team(0)) })).toEqual(answer);
    // And from the shifts of players alone nothing is told of the team.
    const alone = figures({ ...game, tally: tally(players) });
    expect(alone.map((f) => f.id)).not.toContain("shift");
    expect(alone.map((f) => f.id)).not.toContain("length");
  });

  it("tells nothing of a side that is mostly not four or more", () => {
    const thin = team(0);
    thin.rows[0] = [0, 1, key("play"), 900, 4000];
    expect(
      Object.keys(values({ ...game, tally: tally(thin) })).filter(
        (id) => id !== "faceoffs",
      ),
    ).toEqual([]);
  });

  it("tells no faceoffs where the ends are not known", () => {
    const unknown = { ...clock, periods: [{ from: 0, to: 5999, left: null }] };
    expect(values({ ...game, clock: unknown }).faceoffs).toBeUndefined();
  });
});

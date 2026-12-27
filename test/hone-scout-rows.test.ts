import { describe, expect, it } from "vitest";
import { NOT_TOLD, SCOUT_FIGURES } from "../src/copy";
import type { Clock, Tally } from "../src/team/coaching/record/form";
import { type ScoutGame, scout } from "../src/team/coaching/record/scout";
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
const keys = ["shift", "spread", "length", "width", "gap", "play", "ready"];
const key = (name: string) => keys.indexOf(name);
const steps = (at: number, n: number) =>
  Array.from({ length: 16 }, (_, i) => (i === at ? n : 0));

/** What one side was counted: its team rows. */
const team = (shift: number): Pick<Tally, "rows" | "bins"> => ({
  rows: [
    [shift, 1, key("play"), 3000, 4000],
    [shift, 1, key("ready"), 18, 30],
  ],
  bins: [
    [shift, 1, key("shift"), steps(5, 30)],
    ...["spread", "length", "width", "gap"].map(
      (name): Tally["bins"][number] => [shift, 1, key(name), steps(4, 1000)],
    ),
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
const game: ScoutGame = { tally: tally(team(0), players), clock };
const values = (of: ScoutGame, side: "a" | "b" = "a") =>
  Object.fromEntries(scout(of, side).map((r) => [r.id, r.value]));

describe("the figures of a whole team", () => {
  it("answers each row in words, with what it rests on", () => {
    const rows = scout(game, "a");
    expect(rows.map((r) => r.id)).toEqual(Object.keys(SCOUT_FIGURES));
    for (const r of rows) {
      expect(Object.keys(r)).toEqual(["id", "name", "value", "rests"]);
      expect(r.name).toBe(SCOUT_FIGURES[r.id]);
      expect(r.value).not.toBe(NOT_TOLD);
    }
    expect(values(game)).toMatchObject({
      shift: "48 s",
      ready: "60%",
      faceoffsOwn: "25%",
      faceoffsNeutral: "38%",
      faceoffsAttack: "38%",
    });
    const rests = Object.fromEntries(rows.map((r) => [r.id, r.rests]));
    expect(rests).toMatchObject({
      shift: "30 shifts",
      ready: "30 skaters at faceoffs",
      faceoffsOwn: "8 faceoffs",
    });
  });

  it("turns the zones around for the other side and takes its own rows", () => {
    const other = { ...game, tally: tally(team(-1), players) };
    expect(values(other, "b")).toMatchObject({
      faceoffsOwn: "38%",
      faceoffsAttack: "25%",
      shift: "48 s",
    });
    expect(values(other, "a").shift).toBe(NOT_TOLD);
  });

  it("holds nothing of one player", () => {
    const answer = scout(game, "a");
    // With the shifts of players gone, or others in their place, it is the same.
    expect(scout({ ...game, tally: tally(team(0)) }, "a")).toEqual(answer);
    // And from the shifts of players alone nothing is told of the team.
    const alone = scout({ ...game, tally: tally(players) }, "a");
    const fromTally = ["shift", "spread", "length", "width", "gap", "ready"];
    for (const r of alone.filter((r) => fromTally.includes(r.id)))
      expect(r.value).toBe(NOT_TOLD);
    // Every string in the whole answer.
    const strings = (v: unknown): string[] =>
      typeof v === "string" ? [v] : Object.values(v as object).flatMap(strings);
    for (const text of strings(answer))
      expect(text).not.toMatch(/91|93|9,999|9999|77|#/);
  });

  it("tells nothing of a side that is mostly not four or more", () => {
    const thin = team(0);
    thin.rows[0] = [0, 1, key("play"), 900, 4000];
    const told = values({ ...game, tally: tally(thin) });
    for (const id of ["shift", "spread", "length", "width", "gap", "ready"])
      expect(told[id]).toBe(NOT_TOLD);
  });

  it("tells no faceoffs where the ends are not known", () => {
    const unknown = { ...clock, periods: [{ from: 0, to: 5999, left: null }] };
    expect(values({ ...game, clock: unknown }).faceoffsOwn).toBe(NOT_TOLD);
  });
});

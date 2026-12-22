import { describe, expect, test } from "vitest";
import type { SharpeningHistoryRow } from "../api";
import type { SkateLog } from "../skate-log";
import { cycleOf, dueWords, keyLap, laps, steelOf, usedOf } from "./cycle";

const row = (sessionId: string, at: number, hollow: string) =>
  ({
    sessionId,
    at,
    hollow,
    hollowId: "x",
    outcome: "sharpened",
    passes: 8,
    description: "",
  }) as SharpeningHistoryRow;

const log: SkateLog = {
  pairs: [
    { id: "a", name: "Game skates", interval: 4 },
    { id: "b", name: "Old skates", interval: 4 },
  ],
  entries: [
    { id: "1", pairId: "a", at: 50, kind: "outing" },
    { id: "2", pairId: "a", at: 100, kind: "cut", ref: "s1" },
    { id: "3", pairId: "a", at: 300, kind: "outing" },
    { id: "4", pairId: "a", at: 200, kind: "game", ref: "g" },
  ],
};
const history = [row("s2", 400, '1/2"'), row("s1", 100, '5/8"')];
const data = {
  history,
  saved: null,
  current: { id: "x", label: '1/2"' },
};

describe("a pair of skates", () => {
  test("counts from its last cut, oldest first", () => {
    const { cut, skates } = cycleOf(log, "a");
    expect(cut?.id).toBe("2");
    expect(skates.map(({ id }) => id)).toEqual(["4", "3"]);
  });

  test("counts only what was skated after an unlinked sharpening", () => {
    const one: SkateLog = {
      pairs: [{ id: "a", name: "Game skates", interval: 4 }],
      entries: [
        { id: "1", pairId: "a", at: 300, kind: "outing" },
        { id: "2", pairId: "a", at: 500, kind: "outing" },
      ],
    };
    expect(usedOf(one, "a", data).map(({ id }) => id)).toEqual(["2"]);
  });

  test("never takes the preference for the steel", () => {
    const only = { history: [], saved: data.current, current: null };
    expect(steelOf(null, undefined, only).hollow).toBeNull();
  });

  test("takes its hollow from its own linked cut", () => {
    expect(steelOf(log, "a", data)).toEqual({
      hollow: '5/8"',
      cutAt: 100,
      never: false,
    });
  });

  test("never lends one pair the steel of another", () => {
    expect(steelOf(log, "b", data).hollow).toBeNull();
    expect(steelOf(null, undefined, data)).toEqual({
      hollow: '1/2"',
      cutAt: 400,
      never: false,
    });
    expect(
      steelOf(null, undefined, { history: [], saved: null, current: null }),
    ).toEqual({ hollow: null, cutAt: null, never: true });
  });

  test("says when it is due", () => {
    expect(dueWords(3, 4)).toBe("Due in 1 skate");
    expect(dueWords(1, 4)).toBe("Due in 3 skates");
    expect(dueWords(6, 4)).toBe("Due now");
  });

  test("lays the slats: used, coming, left", () => {
    const { skates } = cycleOf(log, "a");
    const coming = [
      { id: "g1", at: 500 },
      { id: "g2", at: 700 },
    ];
    const all = laps(skates, 5, coming, 600);
    expect(all.map(({ kind }) => kind)).toEqual([
      "used",
      "used",
      "coming",
      "coming",
      "empty",
    ]);
    expect(all.map((lap) => lap.kind === "coming" && lap.fresh)).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(all.map((_, index) => keyLap(all, index))).toEqual([
      true,
      true,
      false,
      true,
      false,
    ]);
    // More skates than the pair's own limit still all have a slat.
    expect(laps(skates, 1, coming, null)).toHaveLength(2);
  });
});

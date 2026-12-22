import { describe, expect, it } from "vitest";
import { typeDigit, typed } from "../packages/ui/src/keypad";
import { landing, moved } from "../packages/ui/src/reorder";
import { scored, winner } from "../packages/ui/src/score-entry";
import { answerTone, nextIndex } from "../packages/ui/src/slab";

describe("Choice", () => {
  it("gives an answer its colour by its place", () => {
    expect([0, 1, 2].map((at) => answerTone(at, 3))).toEqual([
      "yes",
      "perhaps",
      "no",
    ]);
    expect([0, 1].map((at) => answerTone(at, 2))).toEqual(["yes", "no"]);
  });
  it("leads the focus round the row", () => {
    expect(nextIndex("ArrowRight", 2, 3)).toBe(0);
    expect(nextIndex("ArrowUp", 0, 3)).toBe(2);
    expect(nextIndex("Home", 2, 3)).toBe(0);
    expect(nextIndex("End", 0, 3)).toBe(2);
    expect(nextIndex("Enter", 0, 3)).toBeNull();
  });
});

describe("Keypad", () => {
  it("keeps 0 and 00 apart and begins anew when it is full", () => {
    expect(typeDigit("", "0", 2)).toBe("0");
    expect(typeDigit("0", "0", 2)).toBe("00");
    expect(typeDigit("17", "8", 2)).toBe("8");
  });
  it("takes only digits from a keyboard or a paste", () => {
    expect(typed("1", "17", 2)).toBe("17");
    expect(typed("17", "178", 2)).toBe("8");
    expect(typed("17", "17x", 2)).toBe("17");
    expect(typed("17", "1", 2)).toBe("1");
    expect(typed("", "#914", 2)).toBe("91");
  });
});

describe("ScoreEntry", () => {
  it("lights both sides with the first goal", () => {
    expect(scored(null, "home", 0, true)).toEqual({ home: 1, away: 0 });
    expect(scored(null, "away", 0)).toEqual({ home: 0, away: 0 });
    expect(scored(null, "away", 7)).toEqual({ home: 0, away: 7 });
  });
  it("stays between 0 and 99 and leaves the other side", () => {
    expect(scored({ home: 2, away: 3 }, "home", -1, true)).toEqual({
      home: 0,
      away: 3,
    });
    expect(scored({ home: 2, away: 3 }, "away", 400)).toEqual({
      home: 2,
      away: 99,
    });
  });
  it("knows who won", () => {
    expect(winner({ home: 5, away: 3 })).toBe("home");
    expect(winner({ home: 0, away: 1 })).toBe("away");
    expect(winner({ home: 2, away: 2 })).toBeNull();
  });
});

describe("Reorder", () => {
  it("moves one item and leaves the same list when nothing moves", () => {
    const list = ["a", "b", "c", "d"];
    expect(moved(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moved(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moved(list, 1, 1)).toBe(list);
    expect(moved(list, 0, 4)).toBe(list);
    expect(moved(list, 0, -1)).toBe(list);
  });
  it("lands where a row covers more than half of another", () => {
    const rows = [
      { top: 0, height: 50 },
      { top: 50, height: 100 },
      { top: 150, height: 50 },
    ];
    expect(landing(rows, 0, 49)).toBe(0);
    expect(landing(rows, 0, 51)).toBe(1);
    expect(landing(rows, 0, 500)).toBe(2);
    expect(landing(rows, 2, -40)).toBe(2);
    expect(landing(rows, 2, -60)).toBe(1);
    expect(landing(rows, 2, -500)).toBe(0);
  });
});

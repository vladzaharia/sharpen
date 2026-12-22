import { describe, expect, it } from "vitest";
import { nextPlace } from "../packages/ui/src/board";
import { sweaterKit } from "../packages/ui/src/ice";
import { contrast } from "../packages/ui/src/palette";
import { clockWords } from "../packages/ui/src/segment";

const cloth = [
  "#ffffff",
  "#000000",
  "#050505",
  "#f1f6f8",
  "#12304f",
  "#808080",
  "#ff6a33",
  "#ffd400",
  "#c23a2b",
  "#17976a",
];

describe("the sweater's colors", () => {
  it("reads on every pair and never changes the cloth", () => {
    for (const primary of cloth)
      for (const secondary of cloth) {
        const kit = sweaterKit({ primary, secondary });
        const pair = `${primary} ${secondary}`;
        expect(kit.body, pair).toBe(primary);
        // White on a middle tone is what a sweater has. The rim carries it.
        expect(contrast(kit.number, kit.body), pair).toBeGreaterThan(3.7);
        expect(contrast(kit.number, kit.rim), pair).toBeGreaterThan(4.5);
        expect(contrast(kit.stripe, kit.body), pair).toBeGreaterThanOrEqual(
          1.5,
        );
      }
  });
  it("has plain cloth without colors", () => {
    const kit = sweaterKit();
    expect(contrast(kit.number, kit.body)).toBeGreaterThan(7);
    expect(sweaterKit({ primary: "red", secondary: "" })).toEqual(kit);
  });
});

describe("the clock in words", () => {
  it("says a time of day as it is written", () => {
    expect(clockWords("9:30", "PM")).toBe("9:30 PM");
    expect(clockWords("9:30")).toBe("9:30");
  });
  it("gives time that is left its units", () => {
    expect(clockWords("10:01", undefined, true)).toBe("10 minutes 1 second");
    expect(clockWords("1:00:05", undefined, true)).toBe("1 hour 5 seconds");
    expect(clockWords("0:00", undefined, true)).toBe("0 seconds");
    expect(clockWords("–", undefined, true)).toBe("–");
  });
});

describe("the arrow keys on a board", () => {
  const spots = [
    { x: 98, y: 452 },
    { x: 202, y: 424 },
    { x: 306, y: 448 },
    { x: 120, y: 542 },
    { x: 284, y: 542 },
    { x: 202, y: 560 },
  ];
  const from = (index: number, key: string) => {
    const at = spots[index];
    return at ? nextPlace(at, spots, key) : -1;
  };
  it("go to the nearest place ahead", () => {
    expect(from(0, "ArrowRight")).toBe(1);
    expect(from(1, "ArrowRight")).toBe(2);
    expect(from(0, "ArrowDown")).toBe(3);
    expect(from(2, "ArrowDown")).toBe(4);
    expect(from(5, "ArrowUp")).toBe(1);
  });
  it("stay where nothing is ahead", () => {
    expect(from(0, "ArrowLeft")).toBe(-1);
    expect(from(1, "ArrowUp")).toBe(-1);
    expect(from(1, "Enter")).toBe(-1);
  });
});

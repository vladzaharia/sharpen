import { describe, expect, it } from "vitest";
import { pageMove } from "../web/shell/moves";

describe("from page to page", () => {
  const forward = { direction: "forward", drawn: false } as const;
  const page = { pathChanged: true };
  it("goes the way of the history", () => {
    expect(pageMove(forward, page, false)).toEqual(["forward"]);
    expect(pageMove({ ...forward, direction: "back" }, page, false)).toEqual([
      "back",
    ]);
  });
  it("shows no motion for a finger's own move, a filter, a replaced page or reduced motion", () => {
    expect(pageMove({ direction: "back", drawn: true }, page, false)).toBe(
      false,
    );
    expect(pageMove(forward, { pathChanged: false }, false)).toBe(false);
    expect(pageMove({ ...forward, direction: "same" }, page, false)).toBe(
      false,
    );
    expect(pageMove(forward, page, true)).toBe(false);
  });
});

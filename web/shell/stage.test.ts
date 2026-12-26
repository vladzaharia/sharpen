import { describe, expect, it } from "vitest";
import type { Paint } from "../../packages/ui/src/paint";
import { type Named, nameField } from "./stage";

const said = (paint: Paint, turn: number, frame = false): Named => ({
  field: { paint },
  frame,
  turn,
});
const top = (...order: Named[]) => {
  const all: Named[] = [];
  for (const one of order) nameField(all, one);
  return all.at(-1)?.field.paint;
};

describe("the field under the header", () => {
  it("is a part's, whether the frame around it speaks before or after it", () => {
    const frame = said("black", 1, true);
    // The page around the frame is drawn first and still counts more than the frame.
    const part = said("snow", 0);
    expect(top(part, frame)).toBe("snow");
    expect(top(frame, part)).toBe("snow");
  });

  it("is the innermost part's, in whatever order they speak", () => {
    const outer = said("steel", 1);
    const inner = said("accent", 2);
    expect(top(inner, outer)).toBe("accent");
    expect(top(outer, inner)).toBe("accent");
  });

  it("is the frame's while nothing in the page says more", () => {
    expect(top(said("accent", 1, true))).toBe("accent");
  });
});

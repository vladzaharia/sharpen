import { describe, expect, it } from "vitest";
import { isEcho, revealMs } from "../packages/ui/src/reveal-state";

describe("reveal", () => {
  const first = { at: 1000, x: 100, y: 200 };

  it("counts a second press in the same place as part of the first", () => {
    expect(isEcho(first, 1300, 110, 210)).toBe(true);
    expect(isEcho(first, 1381, 100, 200)).toBe(false);
    expect(isEcho(first, 1100, 125, 200)).toBe(false);
  });

  it("takes 260 ms, 200 in calm, and less from where it turns round", () => {
    expect(revealMs(0, 1, false)).toBe(260);
    expect(revealMs(0, 1, true)).toBe(200);
    expect(revealMs(0.75, 0, false)).toBe(195);
    expect(revealMs(0.1, 0, false)).toBe(130);
  });
});

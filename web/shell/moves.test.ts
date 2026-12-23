import { afterEach, describe, expect, it, vi } from "vitest";
import { pageMoves } from "./moves";

describe("pageMoves", () => {
  afterEach(() => vi.unstubAllGlobals());

  const types = (hidden: boolean) => {
    vi.stubGlobal("CSS", { supports: () => true });
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.stubGlobal("document", {
      hidden,
      documentElement: { classList: { add() {} } },
      startViewTransition() {},
    });
    const moves = pageMoves(() => ({ direction: "forward", drawn: false }));
    return moves && moves.types({ pathChanged: true });
  };

  it("moves the next page over a page in sight", () => {
    expect(types(false)).toEqual(["forward"]);
  });

  it("starts no transition on a hidden page", () => {
    expect(types(true)).toBe(false);
  });
});

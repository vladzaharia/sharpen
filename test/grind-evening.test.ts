import { describe, expect, it } from "vitest";
import { ringsShort } from "../web/apps/sharpening/jobs";

type Event = Parameters<typeof ringsShort>[0];

/** An evening of booked pairs in the order they come; a "+" books a hollow change. */
const evening = (...pairs: string[]) =>
  ({
    order: pairs.map((_, at) => `p${at}`),
    reservations: pairs.map((pair, at) => ({
      user_id: `p${at}`,
      hollow_id: pair.replace("+", ""),
      hollow_change: pair.endsWith("+") ? 1 : 0,
    })),
    walkIns: [],
    walkups: [],
  }) as unknown as Event;

describe("the rings of an evening", () => {
  it("names no ring that lasts for every pair", () => {
    // Two pairs of three passes, two blades each.
    expect(
      ringsShort(evening("1/2", "1/2"), [{ id: "1/2", left: 12 }], 3),
    ).toEqual([]);
  });

  it("adds up what waits for one ring", () => {
    expect(
      ringsShort(
        evening("1/2", "5/8", "1/2"),
        [
          { id: "1/2", left: 11 },
          { id: "5/8", left: 40 },
        ],
        3,
      ),
    ).toEqual([{ id: "1/2", left: 11, needed: 12 }]);
  });

  it("counts a booked hollow change with its own passes", () => {
    const [plain] = ringsShort(evening("1/2"), [{ id: "1/2", left: 0 }], 3);
    const [change] = ringsShort(evening("1/2+"), [{ id: "1/2", left: 0 }], 3);
    expect(change?.needed).toBeGreaterThan(plain?.needed ?? 0);
  });

  it("leaves out a pair whose hollow is not known", () => {
    expect(ringsShort(evening(""), [{ id: "1/2", left: 0 }], 3)).toEqual([]);
  });
});

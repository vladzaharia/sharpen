import { describe, expect, it } from "vitest";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { clothFor, clothOf } from "./cloth";

describe("the sweaters of a scrimmage", () => {
  it("gives one jersey one sweater colour", () => {
    const session = {
      myNumber: 7,
      myColor: 4,
      links: [{ number: 9, sweater: { color: 9 } }],
    } as unknown as Scrimmage;
    expect(clothFor(session, 7)).toEqual(clothOf(4));
    expect(clothFor(session, 9)).toEqual(clothOf(9));
    expect(clothFor(session, 11)).toBeUndefined();
  });
});

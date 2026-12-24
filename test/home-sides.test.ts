import { describe, expect, it } from "vitest";
import { homeSide, homeSides, noSides } from "../web/apps/home/sides";

describe("Home's sides", () => {
  it("open at Home's own address, kept from being sent on to an only app", () => {
    const { to, search } = homeSide("account", "1");
    expect(to).toBe("/apps");
    expect(search({ guild: "2", q: "x" })).toEqual({
      guild: "1",
      from: "app",
      side: "account",
    });
  });
  it("know only the account: My profile is a page", () => {
    expect(Object.keys(homeSides)).toEqual(["account"]);
    expect(Object.keys(noSides)).toEqual(["account"]);
  });
});

import { describe, expect, it } from "vitest";
import { homeSide, homeSides, noSides } from "../web/apps/home/sides";

describe("Home's sides", () => {
  it("open at Home's own address, kept from being sent on to an only app", () => {
    const { to, search } = homeSide("profile", "1");
    expect(to).toBe("/apps");
    expect(search({ guild: "2", q: "x" })).toEqual({
      guild: "1",
      from: "app",
      side: "profile",
    });
  });
  it("know the profile and the account, and only the account with no server", () => {
    expect(Object.keys(homeSides)).toEqual(["profile", "account"]);
    expect(Object.keys(noSides)).toEqual(["account"]);
  });
});

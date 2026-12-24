import { describe, expect, it } from "vitest";
import { peopleAddress } from "../src/people/address";

const at = (address: string) => {
  const url = new URL(address, "https://sharpen.here");
  return peopleAddress(url.pathname, url.searchParams);
};

describe("an old address of Players or People", () => {
  it.each([
    ["/players", "/people?show=players"],
    ["/players?guild=g", "/people?guild=g&show=players"],
    ["/players?team=t1", "/people?team=t1"],
    ["/players?team=none", "/people?team=none&show=players"],
    ["/players?team=all", "/people?show=players"],
    ["/players?status=review", "/people?show=decide"],
    ["/players?status=suspended", "/people?show=suspended"],
    ["/players?status=ignored", "/people?show=hidden"],
    ["/players?status=league-only", "/people?known=league-only"],
    ["/players?q=hank&player=p1", "/people?q=hank&show=players&player=p1"],
    ["/profiles", "/people"],
    ["/profiles?registered=1&offset=100", "/people?offset=100&show=registered"],
    ["/profiles?player=42", "/people?player=42"],
    ["/profile?id=42&guild=g", "/people?guild=g&player=42"],
  ])("%s lands on %s", (from, to) => expect(at(from)).toBe(to));

  it("leaves one's own profile and other pages alone", () => {
    expect(at("/profile")).toBeNull();
    expect(at("/teams?id=1")).toBeNull();
  });
});

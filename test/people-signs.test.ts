import { expect, test } from "vitest";
import { knownFrom, leagueSign } from "../src/people/facts";

test("a missing source is said only where the team reads it", () => {
  const nobody = { discord: false, league: false };
  expect(knownFrom(nobody, { role: false, roster: false }).missing).toBeNull();
  expect(knownFrom(nobody, { role: true, roster: false }).missing).toBe(
    "discord",
  );
  expect(knownFrom(nobody, { role: true, roster: true }).missing).toBe(
    "league",
  );
});

test("a league with no mark of its own is named and left without one", () => {
  expect(leagueSign("nobody", "24")).toEqual({ name: "League", number: "24" });
});

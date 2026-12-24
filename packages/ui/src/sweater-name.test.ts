import { expect, it } from "vitest";
import { sweaterNameAmong } from "./sweater-name";

it("writes the surname, with the first letter for two who share it", () => {
  const team = ["Charlie Youngblood", "Scott Hanson", "Jack Hanson", "Ogie"];
  expect(team.map((name) => sweaterNameAmong(name, team))).toEqual([
    "Youngblood",
    "S. Hanson",
    "J. Hanson",
    "Ogie",
  ]);
});

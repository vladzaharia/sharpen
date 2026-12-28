import { expect, it } from "vitest";
import { sweaterName, sweaterNameAmong } from "./sweater-name";

it("writes the surname, with the first letter for two who share it", () => {
  const team = ["Charlie Youngblood", "Scott Hanson", "Jack Hanson", "Ogie"];
  expect(team.map((name) => sweaterNameAmong(name, team))).toEqual([
    "Youngblood",
    "S. Hanson",
    "J. Hanson",
    "Ogie",
  ]);
});

it("passes over Jr, Sr and the numbers of a family", () => {
  expect(
    ["Sam Ortiz Jr", "Sam Ortiz Jr.", "Ortiz", "Jr", "Van der Berg III"].map(
      sweaterName,
    ),
  ).toEqual(["Ortiz", "Ortiz", "Ortiz", "Jr", "Berg"]);
});

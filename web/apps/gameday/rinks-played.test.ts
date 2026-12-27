import { expect, it } from "vitest";
import { rinksOf } from "./rinks-played";

it("names the rinks once, the most played first, and no more than three", () => {
  const games = [
    { id: "a", rink: "Oakland Ice Center" },
    { id: "b", rink: " Pineglass Arena" },
    { id: "c", rink: "Pineglass Arena" },
    // The same game read twice, in two months of the calendar.
    { id: "a", rink: "Oakland Ice Center" },
    { id: "a", rink: "Oakland Ice Center" },
    { id: "d", rink: "" },
    { id: "e", rink: null },
    { id: "f", rink: "Sharks Ice" },
    { id: "g", rink: "Yerba Buena" },
  ];
  expect(rinksOf(games)).toEqual([
    "Pineglass Arena",
    "Oakland Ice Center",
    "Sharks Ice",
  ]);
  expect(rinksOf([])).toEqual([]);
});

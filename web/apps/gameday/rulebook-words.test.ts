import { expect, test } from "vitest";
import { markedParts, sentenceOf, titleLines } from "./rulebook-words";

test("a title breaks into even lines and keeps every word", () => {
  expect(titleLines("Offside", 13)).toEqual(["Offside"]);
  const lines = titleLines("Contact after a player dumps the puck", 13);
  expect(lines.join(" ")).toBe("Contact after a player dumps the puck");
  expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(13);
  expect(titleLines("Interchangeability", 8)).toEqual(["Interchangeability"]);
  expect(titleLines("", 8)).toEqual([]);
});

test("marks the words that start with what was typed", () => {
  expect(markedParts("Playoff goalies", "goalie")).toEqual([
    { text: "Playoff ", hit: false },
    { text: "goalies", hit: true },
  ]);
  expect(markedParts("Any rule", "")).toEqual([
    { text: "Any rule", hit: false },
  ]);
});

test("shows the sentence that answers", () => {
  const body = "Skaters come first. A goalie may wear a blank jersey.";
  expect(sentenceOf(body, "goalie")).toBe("A goalie may wear a blank jersey.");
  expect(sentenceOf(body, "")).toBe("Skaters come first.");
});

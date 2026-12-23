import { describe, expect, it } from "vitest";
import { goalieCounters } from "../src/team/coaching/reads";
import { type ReplayWords, topics } from "../src/team/coaching/topics";

const all: [string, ReplayWords][] = [
  ...Object.entries(topics),
  ...Object.entries(goalieCounters).map(
    ([key, counter]): [string, ReplayWords] => [`${key} in net`, counter],
  ),
];

// The longest single word at 100 px still fits a 360 px phone.
const longest = 9;

function short(text: string, words: number) {
  // Sentence case, letters and commas only, so no number and no period.
  expect(text).toMatch(/^[A-Z][a-z]*(,? [a-z]+)*$/);
  expect(text.split(" ").length).toBeLessThanOrEqual(words);
}

describe("words of a replay", () => {
  it.each(all)("%s has short posters and three named steps", (_, words) => {
    short(words.wrong, 3);
    short(words.right, 4);
    for (const word of `${words.wrong} ${words.right}`.split(/\W+/))
      expect(word.length).toBeLessThanOrEqual(longest);
    expect(words.steps).toHaveLength(3);
    for (const step of words.steps) short(step, 3);
    expect(new Set(words.steps).size).toBe(3);
  });

  it("gives every topic and counter its own pair", () => {
    const pairs = all.map(([, { wrong, right }]) => `${wrong} / ${right}`);
    expect(pairs.filter((pair, i) => pairs.indexOf(pair) !== i)).toEqual([]);
  });
});

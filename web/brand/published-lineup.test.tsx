import { renderToStaticMarkup as html } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PublishedLineup, PublishedRink } from "./published-lineup";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

const slots = [
  { slot: "P1R", name: "Avery", number: "00" },
  { slot: "L3W2", name: "Sam", number: "0", mine: true },
  { slot: "G1", name: "Jo", number: "30" },
  { slot: "L1C", name: "Kim", lateMinutes: 15 },
];

it("shows my real unit, original number and shared goalie, without guessing a missing pair", () => {
  const rink = html(<PublishedRink slots={slots} />);
  expect(rink).toContain('aria-label="Jersey 0, you"');
  expect(rink).toContain(">Jo<");
  expect(rink).toContain('data-place="RW"');
  expect(rink).not.toMatch(/Avery|Kim|Open goal|Line 2/);
});

it("identifies sparse published places, in order, without adding vacancies", () => {
  const out = html(<PublishedLineup slots={slots} />);
  expect(out).toContain("Right defense");
  expect(out).toContain("15 minutes late");
  expect(out).toContain('aria-label="Jersey 00"');
  expect(out.indexOf("Goalie")).toBeLessThan(out.indexOf("Forwards"));
  expect(out.indexOf("Line 1")).toBeLessThan(out.indexOf("Line 3"));
  expect(out.indexOf("Line 3")).toBeLessThan(out.indexOf("Defense"));
  expect(out).not.toMatch(/>Open|Line 2|Pair 3/);
});

it("omits unplaced people and marks only explicit openings", () => {
  for (const View of [PublishedLineup, PublishedRink]) {
    expect(html(<View slots={[{ slot: "UN1", name: "Guest" }]} />)).toBe("");
    expect(html(<View slots={[]} openGoal />)).toContain("Open goal");
    expect(html(<View slots={[{ slot: "G1", name: null }]} />)).toContain(
      "Open goal",
    );
    expect(html(<View slots={slots} openGoal />)).not.toContain("Open goal");
  }
});

import { describe, expect, it } from "vitest";
import { type Head, sentHead } from "../src/team/coaching/record/form";
import {
  dueParts,
  type Raises,
  versionsNow,
} from "../src/team/coaching/record/versions";
import list from "../video/record-versions.json";
import madeUp from "./fixtures/record/made-up.json";

const one = { places: 1, puck: 1, answers: 1, skeletons: 1 };
const none = { places: 0, puck: 0, answers: 0, skeletons: 0 };
const first = [{ gain: "first" }];
const raises: Raises = {
  places: [...first, { gain: "gaps" }],
  puck: [...first, { gain: "boards", shape: "tall" }],
  answers: [...first, { gain: "lens", shape: "tall" }, { gain: "all" }],
  skeletons: first,
};

describe("the numbers of a film's reading", () => {
  it("counts a part's raises, as Python does", () => {
    for (const [part, n] of Object.entries(versionsNow()))
      expect(n).toBe(list[part as keyof typeof one].length);
  });

  it("takes an old record as 0 for every part", () => {
    const all = ["places", "puck", "answers", "skeletons"];
    expect(dueParts(undefined)).toEqual(all);
    expect(dueParts(none)).toEqual(all);
    expect(dueParts(versionsNow())).toEqual([]);
  });

  it("is due where a number is higher and the film's shape can gain", () => {
    expect(dueParts(one, "wide", raises)).toEqual(["places", "answers"]);
    expect(dueParts(one, "tall", raises)).toEqual([
      "places",
      "puck",
      "answers",
    ]);
    const two = { places: 2, puck: 2, answers: 2, skeletons: 1 };
    expect(dueParts(two, "wide", raises)).toEqual(["answers"]);
    expect(dueParts({ ...two, answers: 9 }, "wide", raises)).toEqual([]);
  });

  it("keeps them from the page", () => {
    const head = madeUp.head as unknown as Head;
    expect(head.versions).toEqual(one);
    expect(sentHead(head)).not.toHaveProperty("versions");
  });
});

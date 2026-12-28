import { describe, expect, it } from "vitest";
import type { PracticeChange } from "../src/team/coaching/practice-api";
import {
  changeRiver,
  type Done,
  knownSteps,
  opened,
  rivers,
  before as stepsBefore,
  suggested,
} from "../src/team/coaching/rivers";
import type { Place, Step, StepList } from "../src/team/coaching/steps";

const step = (
  id: string,
  stream: string,
  at: number,
  after: string[] = [],
  places: Place[] = ["forward", "defense"],
): Step => ({
  id,
  name: id,
  group: stream,
  stream,
  after,
  order: Object.fromEntries(places.map((place) => [place, at])),
  seen: "never",
  cue: "",
  question: "",
  links: [],
});

/* stops:  stand -> glide -> both (meets shoot's aim)
 *               -> snow (no defense step) -> turn
 * shoot:  grip -> aim */
const list: StepList = {
  version: 2,
  streams: [
    { id: "shoot", name: "Shooting", order: { forward: 2, defense: 1 } },
    { id: "stops", name: "Stops", order: { forward: 1, defense: 2 } },
  ],
  steps: [
    { ...step("stand", "stops", 1), was: "starts" },
    step("glide", "stops", 2, ["stand"]),
    step("snow", "stops", 3, ["stand"], ["forward"]),
    step("turn", "stops", 4, ["snow"]),
    step("grip", "shoot", 5),
    step("aim", "shoot", 6, ["grip"]),
    step("both", "stops", 7, ["glide", "aim"]),
  ],
};
const states = (place: Place, done: Done) =>
  Object.fromEntries(
    rivers(place, done, undefined, list).flatMap((s) =>
      s.steps.map((r) => [r.step.id, r.state]),
    ),
  );
const change = (
  state: Parameters<typeof changeRiver>[0],
  more: object,
  now = 100,
) =>
  changeRiver(
    state,
    { position: "skater", ...more } as Extract<
      PracticeChange,
      { op: "goal" | "step" | "start" }
    >,
    now,
    ["old-skill"],
    list,
  );

describe("streams of steps", () => {
  it("lists the streams of a place, with branches and depth", () => {
    const [stops, shoot] = rivers("forward", { stand: 1 }, "glide", list);
    expect([stops?.name, shoot?.name]).toEqual(["Stops", "Shooting"]);
    expect(rivers("defense", {}, undefined, list)[0]?.name).toBe("Shooting");
    expect(stops).toMatchObject({ done: 1, next: { id: "glide" } });
    expect(stops?.steps[0]?.opens).toEqual(["glide", "snow"]);
    expect(stops?.steps.map((r) => r.depth)).toEqual([0, 1, 1, 2, 2]);
    expect(stops?.steps.map((r) => r.focus)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });
  it("opens a step when everything before it is done", () => {
    expect(states("forward", {})).toMatchObject({
      stand: "open",
      glide: "ahead",
      grip: "open",
      both: "ahead",
    });
    expect(states("forward", { stand: 1, glide: 2 }).both).toBe("ahead");
    const done = { stand: 1, glide: 2, grip: 3, aim: 4 };
    expect(states("forward", done).both).toBe("open");
    expect(opened("aim", "forward", done, list).map((s) => s.id)).toEqual([
      "both",
    ]);
    expect(opened("stand", "forward", { stand: 1 }, list)).toHaveLength(2);
  });
  it("counts a step a position lacks as done behind it", () => {
    expect(states("forward", {}).turn).toBe("ahead");
    expect(states("defense", {}).turn).toBe("open");
    expect(stepsBefore("turn", "defense", {}, list)).toEqual([]);
  });
  it("names what is still to do before a step, in order", () => {
    expect(stepsBefore("both", "forward", {}, list)).toEqual([
      "stand",
      "glide",
      "grip",
      "aim",
    ]);
    expect(stepsBefore("turn", "forward", { stand: 1 }, list)).toEqual([
      "snow",
    ]);
  });
  it("goes on with what the step done last has opened", () => {
    // Glide is open too and comes first in the stream.
    expect(suggested("forward", { stand: 1, snow: 2 }, list)?.id).toBe("turn");
    expect(suggested("forward", { snow: 1, stand: 2 }, list)?.id).toBe("glide");
    // Nothing opened by the last one: the first open step of its stream.
    expect(suggested("forward", { stand: 1, glide: 2 }, list)?.id).toBe("snow");
  });
  it("goes on in the stream of the step done last", () => {
    expect(suggested("forward", {}, list)?.id).toBe("stand");
    expect(suggested("defense", {}, list)?.id).toBe("grip");
    expect(suggested("forward", { grip: 5 }, list)?.id).toBe("aim");
    expect(suggested("forward", { grip: 5, aim: 6 }, list)?.id).toBe("stand");
  });
});

describe("changing the focus and what is done", () => {
  it("refuses a step that is ahead", () => {
    for (const more of [
      { op: "goal", skill: "glide" },
      { op: "step", skill: "glide", done: true },
    ])
      expect(() => change({}, more)).toThrow(
        "Finish the step before it first.",
      );
    expect(() => change({}, { op: "goal", skill: "nothing" })).toThrow(
      "Choose a step.",
    );
    expect(change({}, { op: "goal", skill: "old-skill" }).goals.skater).toBe(
      "old-skill",
    );
  });
  it("refuses a step the player's place does not have", () => {
    for (const more of [
      { op: "goal", skill: "snow" },
      { op: "step", skill: "snow", done: true },
      { op: "start", skill: "snow" },
    ])
      expect(() =>
        change({ steps: { stand: 1 } }, { ...more, place: "defense" }),
      ).toThrow("Choose a step.");
    expect(
      change(
        { steps: { snow: 1 } },
        { op: "step", skill: "snow", done: false, place: "defense" },
      ).steps,
    ).toEqual({});
  });
  it("marks done once and clears the focus on it", () => {
    const first = change(
      { goals: { skater: "starts", goalie: "g" } },
      { op: "step", skill: "stand", done: true },
    );
    expect(first).toEqual({ goals: { goalie: "g" }, steps: { stand: 100 } });
    expect(
      change(first, { op: "step", skill: "stand", done: true }, 200),
    ).toEqual(first);
  });
  it("takes a step back and leaves later ones done", () => {
    const state = { steps: { stand: 1, glide: 2, gone: 3 } };
    const back = change(state, { op: "step", skill: "stand", done: false });
    expect(back.steps).toEqual({ glide: 2 });
    expect(change(back, { op: "step", skill: "stand", done: false })).toEqual(
      back,
    );
    expect(knownSteps(state.steps, list)).toEqual({ stand: 1, glide: 2 });
  });
  it("starts here: everything before is done and it is the focus", () => {
    const here = change(
      { steps: { stand: 1 } },
      { op: "start", skill: "both" },
    );
    expect(here).toEqual({
      goals: { skater: "both" },
      steps: { stand: 1, glide: 100, grip: 100, aim: 100 },
    });
    expect(change(here, { op: "start", skill: "both" }, 200)).toEqual(here);
    expect(
      change({}, { op: "start", skill: "turn", place: "defense" }).steps,
    ).toEqual({});
  });
  it("keeps a saved focus that is ahead now", () => {
    const state = { goals: { skater: "both" } };
    expect(
      change(state, { op: "step", skill: "grip", done: true }).goals.skater,
    ).toBe("both");
    expect(
      rivers("forward", {}, "both", list)[0]?.steps.find((r) => r.focus),
    ).toMatchObject({ state: "ahead", step: { id: "both" } });
  });
});

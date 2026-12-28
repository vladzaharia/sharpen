import { describe, expect, it } from "vitest";
import { namedStep } from "../src/team/coaching/rivers";
import {
  stepCard,
  stepDrills,
  stepGroups,
} from "../src/team/coaching/step-card";
import { stepList } from "../src/team/coaching/steps";

type Data = Parameters<typeof stepCard>[0];
const now = Date.parse("2026-12-24T20:00:00-08:00") / 1000;
const data = (more: object = {}, practice: object = {}) =>
  ({
    now,
    next: null,
    last: null,
    practice: { log: [], ...practice },
    ...more,
  }) as unknown as Data;
const at = (position: string | null, spot: string | null = null) => ({
  spot,
  unit: [{ name: "Ted Hitchcock", position, self: true }],
});

describe("the step on the card", () => {
  it("goes by the place in the lineup", () => {
    const line = (more: object, role: "skater" | "goalie" = "skater") =>
      stepCard(data(more), role)?.line;
    expect(line({ next: at("Left defense") })).toBe(
      "A good next step for defense.",
    );
    // The words a published lineup uses for a pair.
    expect(line({ next: at("Right D") })).toBe("A good next step for defense.");
    expect(line({ next: at("Center") })).toBe("A good next step for forwards.");
    expect(line({ last: { unit: [], spot: "Pair 1, Left" } })).toBe(
      "A good next step for defense.",
    );
    expect(line({})).toBe("");
    expect(line({ next: at("Center") }, "goalie")).toBe(
      "A good next step for goalies.",
    );
  });
  it("says whose pick it is, and drops a goalie's pick for a skater", () => {
    const goals = { skater: "shot-on-net", goalie: "posts" };
    expect(stepCard(data({}, { goals }), "skater")).toMatchObject({
      step: { id: "shot-on-net" },
      line: "Your pick",
    });
    expect(
      stepCard(data({}, { goals: { skater: "posts" } }), "skater")?.why,
    ).toBeNull();
  });
  it("goes on from what is done, and keeps a focus that is ahead", () => {
    const first = stepCard(data(), "skater")?.step.id as string;
    const steps = { [first]: now - 60 };
    const next = stepCard(data({}, { steps }), "skater");
    expect(next?.step.id).not.toBe(first);
    expect(next?.why).toBeNull();
    expect(next?.suggested?.id).toBe(next?.step.id);
    const goals = { skater: "quick-turn-up" };
    expect(stepCard(data({}, { goals, steps }), "skater")).toMatchObject({
      step: { id: "quick-turn-up" },
      line: "Your pick",
    });
  });
  it("keeps a focus the place lacks for when they are back there", () => {
    const goals = { skater: "across-to-partner" };
    const card = (position?: string) =>
      stepCard(
        data(position ? { next: at(position) } : {}, { goals }),
        "skater",
      );
    const theirs = { step: { id: "across-to-partner" }, line: "Your pick" };
    expect(card("Left D")).toMatchObject(theirs);
    const forward = card("Center");
    expect(forward?.step.order.forward).toBeDefined();
    expect(forward?.line).toBe("A good next step for forwards.");
    expect(card("Left D")).toMatchObject(theirs);
    // With no lineup, they are where their focus is.
    expect(card()).toMatchObject(theirs);
    expect(card()?.groups.flatMap((g) => g.steps.map((x) => x.id))).toContain(
      "front-while-partner-goes",
    );
  });
  it("has no card once every step is done, unless one is picked", () => {
    const steps = Object.fromEntries(stepList.steps.map((s) => [s.id, 1]));
    expect(stepCard(data({}, { steps }), "skater")).toBeUndefined();
    const goals = { skater: "short-shifts" };
    expect(stepCard(data({}, { goals, steps }), "skater")?.line).toBe(
      "Your pick",
    );
  });
  it("marks a drill logged today", () => {
    const first = stepCard(data(), "skater");
    const log = [{ at: now - 3600, drills: [first?.drill.i] }];
    expect(stepCard(data({}, { log }), "skater")?.drill).toMatchObject({
      i: first?.drill.i,
      done: true,
    });
  });
  it("opens every drill of every step, and accepts each for its own position", () => {
    for (const step of stepList.steps) {
      expect(stepDrills(step).length, step.id).toBeGreaterThan(0);
      const goalie = step.order.goalie !== undefined;
      expect(namedStep(step.id, goalie)?.id).toBe(step.id);
      expect(namedStep(step.id, !goalie), step.id).toBeUndefined();
    }
    expect(namedStep("", false)).toBeUndefined();
  });
  it("keeps the pick in the list when it is of another place", () => {
    const ids = (chosen?: (typeof stepList.steps)[number]) =>
      stepGroups("defense", chosen).flatMap((g) => g.steps.map((s) => s.id));
    const other = stepList.steps.find(
      (s) => s.order.defense === undefined && s.order.forward !== undefined,
    );
    expect(ids()).not.toContain(other?.id);
    if (other) expect(ids(other)).toContain(other.id);
  });
});

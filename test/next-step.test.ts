import { describe, expect, it } from "vitest";
import { startingSkills } from "../src/team/coaching/development";
import {
  drillsFor,
  type NextStepInput,
  nextStep,
  stepsFor,
} from "../src/team/coaching/next-step";
import { type Place, stepList } from "../src/team/coaching/steps";
import { exerciseIds } from "../src/training/away/catalog";
import { forPosition } from "../src/training/away/positions";
import { exercise } from "../src/training/away/session";
import { minimum } from "../src/training/summary";

const places: Place[] = ["forward", "defense", "goalie"];
// Noon in Los Angeles, 2026-12-10.
const now = 1_796_932_800;
const input = (more: Partial<NextStepInput> = {}): NextStepInput => ({
  place: "forward",
  now,
  timeZone: "America/Los_Angeles",
  practiced: [],
  exercised: [],
  ...more,
});

describe("the step list", () => {
  const { steps } = stepList;

  it("has each step once, ordered without gaps for every place", () => {
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    expect(stepsFor("forward")).toHaveLength(24);
    expect(stepsFor("defense")).toHaveLength(23);
    expect(stepsFor("goalie")).toHaveLength(14);
    for (const place of places)
      expect(stepsFor(place).map((s) => s.order[place])).toEqual(
        stepsFor(place).map((_, i) => i + 1),
      );
  });

  it("links every step to a drill and an exercise we have", () => {
    for (const step of steps) {
      const goalie = step.order.goalie !== undefined;
      const drills = step.links.filter((l) => l.kind === "drill");
      expect(drillsFor(step), step.id).toHaveLength(drills.length);
      expect(drills.length, step.id).toBeGreaterThan(0);
      for (const d of drillsFor(step))
        expect(
          step.links.find((l) => l.id === d.id)?.people,
          `${step.id} ${d.id}`,
        ).toBe(minimum(d.i));
      const moves = step.links.filter((l) => l.kind === "exercise");
      expect(moves.length, step.id).toBeGreaterThan(0);
      for (const { id } of moves) {
        expect(exerciseIds, step.id).toContain(id);
        const move = exercise(id);
        expect(
          move && forPosition(move, goalie ? "goalie" : "skater"),
          `${step.id} ${id}`,
        ).toBeDefined();
      }
    }
  });

  it("keeps its words short and makes no claim", () => {
    for (const { id, name, cue, question } of steps) {
      expect(name.length, id).toBeLessThanOrEqual(32);
      expect(cue.length, id).toBeLessThanOrEqual(70);
      expect(question.length, id).toBeLessThanOrEqual(60);
      expect(`${name} ${cue} ${question}`, id).not.toMatch(
        /\b(he|his|him|she|her|because|will|guaranteed?|improve\w*|better|faster|stronger|prevents?|so that|leads? to|mistakes?|path|usually|hone|camera|film|footage|model|AI|we saw|measured|detect\w*)\b/i,
      );
    }
  });

  it("takes over every starting skill", () => {
    for (const role of ["skater", "goalie"] as const)
      for (const { skill } of startingSkills(role)) {
        const place = role === "goalie" ? "goalie" : "forward";
        const card = nextStep(input({ place, pick: skill.id }));
        expect(card?.why, skill.id).toBe("Your pick");
      }
  });
});

describe("choosing a step", () => {
  it("gives the whole place the same first step, solo drill first", () => {
    expect(nextStep(input())).toEqual(nextStep(input()));
    expect(nextStep(input())).toMatchObject({
      step: { id: "short-shifts" },
      why: null,
      exercise: { id: "fast-feet", done: false },
    });
    expect(nextStep(input({ place: "defense" }))).toMatchObject({
      step: { id: "inside-lane" },
      drill: { id: "backward-c-cuts", people: 1, done: false },
    });
    expect(nextStep(input({ place: "goalie" }))?.step.id).toBe("g-stance");
    expect(nextStep(input({ place: undefined }))?.step.id).toBe("short-shifts");
  });

  it("teaches what a step needs before the step", () => {
    const before = [
      ["stop-both-ways", "quick-turn-up"],
      ["pass-and-catch", "first-touch"],
      ["pass-and-catch", "clean-first-pass"],
      ["eyes-up-handling", "carried-entry"],
      ["shot-on-net", "shoot-in-stride"],
      ["hold-a-gap", "tight-gap"],
    ];
    const orders = {
      forward: before,
      defense: [...before, ["front-to-back", "hold-a-gap"]],
      goalie: [
        ["g-stance", "g-shuffle"],
        ["g-shuffle", "g-push"],
        ["g-short-side", "posts"],
      ],
    };
    for (const [place, pairs] of Object.entries(orders)) {
      const ids = stepsFor(place as Place).map((s) => s.id);
      for (const [first = "", then = ""] of pairs) {
        expect(ids).toContain(first);
        expect(ids.indexOf(first), `${place}: ${first}`).toBeLessThan(
          ids.indexOf(then),
        );
      }
    }
  });

  it("lets the player's pick win, within skating or goaltending", () => {
    expect(nextStep(input({ pick: "shot-on-net" }))?.step.id).toBe(
      "shot-on-net",
    );
    expect(
      nextStep(input({ place: "defense", pick: "high-forward" }))?.step.id,
    ).toBe("high-forward");
    for (const pick of ["g-depth", "nothing"])
      expect(nextStep(input({ pick }))).toMatchObject({
        step: { id: "short-shifts" },
        why: null,
      });
  });

  it("moves on from what was done, and keeps today's on the card", () => {
    const pick = "hold-a-gap";
    const first = nextStep(input({ pick }));
    expect(first?.drill.id).toBe("backward-c-cuts");
    const done = (at: number) =>
      nextStep(
        input({
          pick,
          practiced: [{ at, drills: [19] }],
          exercised: [{ at, id: "reverse-lunge" }],
        }),
      );
    expect(done(now - 3600)).toMatchObject({
      drill: { id: "backward-c-cuts", done: true },
      exercise: { id: "reverse-lunge", done: true },
    });
    // 13 hours before noon is the evening before.
    expect(done(now - 13 * 3600)).toMatchObject({
      drill: { id: "forward-to-backward-pivot", done: false },
      exercise: { id: "mountain-climber", done: false },
    });
  });

  it("chooses what the player's gear allows", () => {
    const pick = "short-outlet";
    expect(nextStep(input({ pick }))?.exercise.id).toBe("goblet-squat");
    const gear = { net: false, equipment: [] };
    expect(nextStep(input({ pick, gear }))?.exercise.id).toBe(
      "single-leg-hinge",
    );
    expect(nextStep(input({ pick: "shoot-in-stride", gear }))?.drill.id).toBe(
      "moving-catch",
    );
  });

  it("has a card for every step", () => {
    for (const place of places)
      for (const step of stepsFor(place))
        expect(
          nextStep(input({ place, pick: step.id })),
          step.id,
        ).toBeDefined();
  });
});

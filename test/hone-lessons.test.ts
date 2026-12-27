import { describe, expect, it } from "vitest";
import {
  highlightLesson,
  type Lesson,
  playLesson,
  topicLesson,
} from "../src/team/coaching/lessons";
import { goalieCounters, teachingSetup } from "../src/team/coaching/reads";
import {
  type HighlightKind,
  highlightNames,
} from "../src/team/coaching/replay-highlights";
import { type Metric, topics } from "../src/team/coaching/topics";
import {
  type ExerciseId,
  exerciseIds,
  exercises,
} from "../src/training/away/catalog";
import { activity, previewDrill, ratingFor } from "../src/training/practice";
import { relatedSkill } from "../src/training/skills";
import { goaliePace, summaries, validSetup } from "../src/training/summary";

type Target = [i: number, detail: string, movement: ExerciseId];

function verify(result: Lesson | undefined, [i, detail, movement]: Target) {
  expect.assert(result);
  const count = Number(detail[0]);
  const net = detail.endsWith("g");
  expect(result.ice).toEqual({ i, count, net, detail });
  const drill = previewDrill(i, result.ice);
  expect.assert(drill);
  expect(drill).toMatchObject({ selectedCount: count, selectedGoalie: net });
  expect(drill.roles.length + Number(net)).toBe(count);
  expect(exerciseIds[result.away]).toBe(movement);
  expect(exercises[result.away]).toMatchObject({
    id: movement,
    role: net ? "goalie" : "skater",
  });
  expect(result.cue.trim()).toBeTruthy();
  expect(result.check.trim()).toBeTruthy();
  expect(result.awayFocus.trim()).toBeTruthy();
  expect(new Set([result.cue, result.check, result.awayFocus]).size).toBe(3);
  return result;
}

const topicsToPractice: Record<Metric, Target> = {
  onTime: [0, "2s", "single-leg-balance"],
  offside: [0, "2s", "single-leg-balance"],
  touch: [2, "2s", "band-press"],
  returning: [5, "2s", "calf-raise"],
  change: [38, "2s", "calf-raise"],
  press1: [1, "2s", "single-leg-hinge"],
  press2: [1, "3s", "single-leg-hinge"],
  ownClear: [1, "2s", "single-leg-hinge"],
  retrieval: [1, "2s", "single-leg-hinge"],
  finish: [6, "2s", "split-squat"],
  support: [1, "3s", "single-leg-hinge"],
  postSeal: [62, "2g", "post-close"],
  steer: [60, "2g", "low-sweep"],
  goaliePass: [69, "3g", "outlet-turn"],
  scout16: [32, "2s", "shoulder-tap"],
  scout17: [24, "2s", "band-press"],
  goalieSet: [31, "3g", "wide-squat"],
  hold: [44, "2g", "band-rotation"],
  reset: [51, "3g", "bridge-march"],
  scout0: [32, "2s", "shoulder-tap"],
  scout1: [25, "2s", "reverse-lunge"],
  scout2: [33, "3s", "shoulder-tap"],
  scout3: [34, "2s", "shoulder-tap"],
  scout4: [2, "2s", "band-press"],
  scout5: [36, "2s", "single-leg-balance"],
  scout6: [35, "1s", "shoulder-tap"],
  scout7: [1, "2s", "single-leg-hinge"],
  scout8: [1, "2s", "single-leg-hinge"],
  scout9: [32, "2s", "shoulder-tap"],
  scout10: [25, "2s", "reverse-lunge"],
  scout11: [39, "3s", "reverse-lunge"],
  scout12: [33, "3s", "shoulder-tap"],
  scout13: [37, "2s", "single-leg-hinge"],
  scout14: [5, "2s", "calf-raise"],
  scout15: [25, "2s", "reverse-lunge"],
};

const counters: Partial<Record<Metric, Target>> = {
  scout7: [50, "3g", "wall-push-up"],
  scout10: [59, "2g", "crease-step"],
  scout11: [67, "3g", "post-close"],
  scout12: [65, "3g", "screen-peek"],
  scout13: [69, "3g", "outlet-turn"],
  scout14: [47, "2g", "shuffle"],
  scout16: [69, "3g", "outlet-turn"],
  scout17: [60, "2g", "low-sweep"],
  scout1: [29, "1g", "wide-squat"],
  scout2: [48, "3g", "bird-dog"],
  scout3: [7, "3g", "band-abduction"],
  scout6: [30, "2g", "band-rotation"],
};

describe("Practice from a reviewed topic", () => {
  const keys = Object.keys(topics) as Metric[];
  it.each(keys)("keeps the shared cue, setup and role for %s", (key) => {
    const lesson = verify(topicLesson(key), topicsToPractice[key]);
    expect(lesson.cue).toBe(topics[key].action);
    expect(lesson.ice).toEqual(teachingSetup(key));
    expect(lesson.ice.net).toBe(topics[key].kind === "goalie");
    const counter = topicLesson(key, true);
    const target = counters[key];
    if (target) {
      const keeper = verify(counter, target);
      expect(keeper.cue).toBe(goalieCounters[key]?.action);
      expect(keeper.ice).toEqual(teachingSetup(key, true));
      expect(keeper.check).not.toBe(lesson.check);
    } else {
      expect(goalieCounters[key]).toBeUndefined();
      expect(counter).toBeUndefined();
    }
  });

  it("distinguishes the read even when the drill is the same", () => {
    const checks = keys.map((key) => topicLesson(key)?.check);
    expect(new Set(checks).size).toBe(keys.length);
    expect(topicLesson("press2")?.check).toMatch(/both lanes/);
    expect(topicLesson("support")?.check).toMatch(/before pickup/);
    expect(topicLesson("scout5")?.check).toMatch(/whole puck/);
    expect(topicLesson("goalieSet")?.check).toMatch(/before calling/);
    expect(topicLesson("hold")?.check).toMatch(/reachable.*first try/);
    expect(topicLesson("reset")?.check).toMatch(/rebound/);
  });
});

describe("From rehearsal to a decision", () => {
  it("gives the wall winger and retriever separate jobs and scores the read separately", () => {
    const lesson = topicLesson("press2");
    expect.assert(lesson);
    expect(previewDrill(lesson.ice.i, lesson.ice)?.roles).toEqual([
      "Retrieve",
      "Low option",
      "Wall option",
    ]);
    expect(lesson.check).toMatch(
      /wall winger.*call before pickup.*blade.*open/i,
    );
    expect(lesson.check).toMatch(
      /retriever.*low.*wall.*hold if both lanes close/i,
    );
    expect(lesson.check).toMatch(/correct choices.*separately.*catches/i);
  });

  it("uses a single partner for both change calls and one skater for the clearance", () => {
    expect(previewDrill(38, teachingSetup("change"))?.roles).toEqual([
      "Change",
      "Call both",
    ]);
    const sweep = topicLesson("scout6");
    expect.assert(sweep);
    expect(previewDrill(sweep.ice.i, sweep.ice)?.roles).toEqual(["Clear wide"]);
    expect(sweep.check).toContain("stationary puck");
  });

  it("keeps the stationary and moving tasks distinct", () => {
    const delay = topicLesson("scout10");
    const chip = topicLesson("scout5");
    expect.assert(delay && chip);
    expect(previewDrill(25, delay.ice)?.roles).toEqual(["Point", "Back up"]);
    expect(previewDrill(25, delay.ice)?.target).toContain("stop under control");
    expect(activity(25, 2, false, true).progression).toContain(
      "choose when to glide",
    );
    expect(delay.check).toMatch(
      /stride short.*full play.*slow.*shorten.*inside/i,
    );
    expect(delay.cue).toContain("trailer");
    expect(previewDrill(36, chip.ice)?.target).toContain("entry order only");
    expect(activity(36, 2, false, true).target).toContain(
      "chip with support or regroup",
    );
    expect(chip.check).toMatch(/whole puck.*full play.*chip.*turn back/i);
  });

  it("requires a screen and a puck mover for the no-shot goalie call", () => {
    const keeper = topicLesson("scout2", true);
    expect.assert(keeper);
    expect(previewDrill(keeper.ice.i, keeper.ice)?.roles).toEqual([
      "Move the puck",
      "Screen",
    ]);
    expect(goaliePace(keeper.ice.i)).toBe("No shots");
    expect(keeper.check).toMatch(/call.*side before.*screen clears/i);
    expect(keeper.start?.cue).toMatch(/crease edge.*cone/);
    expect(keeper.start?.cue).not.toMatch(/screen|traffic/);
    expect(topicLesson("scout2")?.start).toBeUndefined();
  });

  it("pairs each advanced goalie task with a shot-free solo movement", () => {
    for (const [lesson, i, action] of [
      [topicLesson("scout2", true), 28, /crease edge/],
      [topicLesson("goalieSet"), 41, /push.*hold/i],
      [highlightLesson("goal", true), 41, /push.*hold/i],
      [topicLesson("reset"), 42, /butterfly.*cone/i],
    ] as const) {
      expect.assert(lesson?.start);
      const { start, ice } = lesson;
      expect(start).toEqual({
        i,
        net: true,
        count: 1,
        detail: "1g",
        cue: expect.stringMatching(action),
      });
      expect(goaliePace(start.i)).toBe("No shots");
      expect(ratingFor(activity(i, 1, true)).difficulty).toBeLessThan(
        ratingFor(activity(ice.i, ice.count, true)).difficulty,
      );
    }
    expect(topicLesson("hold")?.start).toBeUndefined();
    expect(highlightLesson("goal")?.start).toBeUndefined();
  });

  it("starts backward skating with a solo lane and no imagined carrier", () => {
    const start = topicLesson("scout10")?.start;
    expect(start).toEqual({
      i: 19,
      net: false,
      count: 1,
      detail: "1s",
      cue: expect.stringMatching(/behind.*pushes/i),
    });
    expect(ratingFor(activity(19, 1, false)).basic).toBe(true);
  });

  it("opens beginner balance for entries and the skater rush, with the step version first", () => {
    const step = exercises.find((x) => x.id === "skater-bound")?.easier;
    expect.assert(step);
    for (const lesson of [
      topicLesson("onTime"),
      topicLesson("offside"),
      topicLesson("scout5"),
      highlightLesson("rush"),
    ]) {
      expect.assert(lesson);
      expect(lesson.awayFocus).toContain(step);
      const exercise = exercises[lesson.away];
      expect(exercise).toMatchObject({
        level: "Beginner",
        role: "skater",
        equipment: "None",
      });
      expect(exercise?.steps.join(" ")).not.toMatch(/jump|bound|hop/i);
    }
    expect(highlightLesson("rush", true)?.away).toBe(
      exerciseIds.indexOf("shuffle"),
    );
  });
});

const skater: Record<HighlightKind, Target> = {
  pass: [24, "2s", "band-press"],
  goal: [6, "2s", "split-squat"],
  save: [35, "1s", "shoulder-tap"],
  shot: [6, "1s", "split-squat"],
  block: [33, "3s", "shoulder-tap"],
  takeaway: [32, "2s", "shoulder-tap"],
  deke: [11, "1s", "side-lunge"],
  rush: [27, "3s", "single-leg-balance"],
  contact: [16, "1s", "squat"],
  recovery: [1, "2s", "single-leg-hinge"],
};
const inNet: Partial<Record<HighlightKind, Target>> = {
  pass: [64, "3g", "return-track"],
  block: [66, "3g", "screen-peek"],
  recovery: [69, "3g", "outlet-turn"],
  goal: [31, "3g", "wide-squat"],
  save: [30, "2g", "band-rotation"],
  shot: [45, "2g", "wide-squat"],
  deke: [45, "2g", "wide-squat"],
  rush: [47, "2g", "shuffle"],
};

describe("Anonymous highlight study", () => {
  it.each(Object.keys(highlightNames) as HighlightKind[])(
    "keeps %s observational and only offers a relevant goalie drill",
    (kind) => {
      const field = verify(highlightLesson(kind), skater[kind]);
      const keeper = highlightLesson(kind, true);
      const target = inNet[kind];
      if (target) verify(keeper, target);
      else expect(keeper).toBeUndefined();
      for (const lesson of [field, keeper]) {
        if (!lesson) continue;
        expect(lesson.cue).not.toMatch(
          /\b(you|your|we|our|they|their|scored|saved|won|lost|foul|penalty)\b|#\d/i,
        );
      }
    },
  );

  it("uses solo braking for contact and a shot-free passing lane for a block", () => {
    const contact = highlightLesson("contact");
    expect(contact?.cue).toContain("turn away");
    expect(contact?.check).toContain("stop short");
    expect(highlightLesson("block")?.check).toContain("No shots");
    expect(highlightLesson("save")?.check).toContain("outside the crease");
  });

  it("does not invent a lesson from an unknown label", () => {
    for (const key of ["unknown", "constructor", "__proto__"]) {
      for (const goalie of [false, true]) {
        expect(topicLesson(key as Metric, goalie)).toBeUndefined();
        expect(highlightLesson(key as HighlightKind, goalie)).toBeUndefined();
      }
    }
  });
});

describe("Authored scrimmage plays", () => {
  const cue = "Find the open lane.";
  const rep = "Switch roles after three passes on each side.";

  it("retains the exact cue, rep and skater setup for every available drill", () => {
    for (const drill of summaries.keys()) {
      for (const count of [1, 2, 3]) {
        const play = Object.freeze({ cue, rep, drill, count });
        const result = playLesson(play);
        if (!validSetup(drill, count, false)) {
          expect(result).toBeUndefined();
          continue;
        }
        expect(result, `drill ${drill} with ${count} skaters`).toMatchObject({
          cue,
          check: rep,
          ice: { i: drill, count, net: false, detail: `${count}s` },
        });
        expect.assert(result);
        expect(previewDrill(drill, result.ice)).toMatchObject({
          selectedCount: count,
          selectedGoalie: false,
        });
        const id =
          drill === 7
            ? "band-press"
            : [0, 27, 36].includes(drill)
              ? "single-leg-balance"
              : relatedSkill(drill, false)?.away;
        expect(exercises[result.away]).toMatchObject({ id, role: "skater" });
        expect(result.awayFocus.trim()).toBeTruthy();
      }
    }
  });

  it("uses only the authored instructions and leaves the replay context behind", () => {
    const play = {
      drill: 1,
      count: 3,
      cue: "Check inside.  Then turn.",
      rep: "Call “wall” only when open.",
      title: "Private example",
      steps: [{ seconds: 12, marks: [{ name: "Skater" }] }],
    };
    const result = playLesson(play);
    expect.assert(result);
    expect(result).toStrictEqual({
      cue: play.cue,
      check: play.rep,
      ice: { i: 1, count: 3, net: false, detail: "3s" },
      away: exerciseIds.indexOf("single-leg-hinge"),
      awayFocus: topicLesson("press2")?.awayFocus,
    });
    expect(playLesson({ ...play, cue: "" })).toBeUndefined();
    expect(playLesson({ ...play, rep: " " })).toBeUndefined();
  });

  it("preserves index zero and the skater version of the post drill", () => {
    verify(playLesson({ cue, rep, drill: 0, count: 1 }), [
      0,
      "1s",
      "single-leg-balance",
    ]);
    const passes = verify(playLesson({ cue, rep, drill: 7, count: 2 }), [
      7,
      "2s",
      "band-press",
    ]);
    expect(previewDrill(7, passes.ice)?.title).toBe("Pass from below the net");
  });

  it.each([
    [-1, 1],
    [999, 1],
    [1.5, 2],
    [0, 0],
    [1, 2.5],
    [1, 4],
    [24, 1],
    [31, 3],
  ])(
    "refuses unavailable drill %i with %i skaters instead of switching setups",
    (drill, count) => {
      expect(playLesson({ cue, rep, drill, count })).toBeUndefined();
    },
  );
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { defaultSheet } from "../../../../src/training/away/session";
import type { ActiveWorkout } from "../../../../src/training/away/workout";
import { StageContext } from "../../../shell/stage";
import { Workouts } from "./workouts";

/** First strides, with this many of its sets done in order. */
function running(done: number, paused?: number): ActiveWorkout {
  const sheet = defaultSheet("steady-start");
  if (!sheet) throw new Error("No such workout");
  sheet.lines
    .flatMap((line) => line.sets)
    .slice(0, done)
    .forEach((set, i) => {
      set.order = i + 1;
    });
  return { key: "steady-start", done, at: 0, paused, sheet };
}

// A linked stylesheet with no address is a React error, and a test fails on it.
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./workouts.css?url", () => ({ default: "/workouts.css" }));

const nothing = () => {};
const stage = {
  setTop: nothing,
  setLit: nothing,
  setQuiet: nothing,
  name: nothing,
  arrive: nothing,
};

/** The words of the line that says where the workout stopped. */
function line(active?: ActiveWorkout) {
  const yes = async () => true;
  const html = renderToStaticMarkup(
    <StageContext value={stage}>
      <Workouts
        state={{ saved: [], log: [], active }}
        busy={false}
        send={yes}
        change={yes}
        open={nothing}
        back={nothing}
        browse={nothing}
        editRoutine={nothing}
        filters={{}}
        filter={nothing}
      />
    </StageContext>,
  );
  return html
    .match(/<p[^>]*hone-workouts__stopped[^>]*>(.*?)<\/p>/)?.[1]
    ?.split(/<[^>]+>/)
    .filter(Boolean);
}

describe("The line of a workout under way", () => {
  it("says it is paused, at which exercise and which set", () => {
    expect(line(running(1, 60))).toEqual([
      "Paused",
      "Bodyweight squat",
      "Set 2 of 2",
    ]);
  });
  it("says the exercise and set of a running workout", () => {
    expect(line(running(2))).toEqual(["Standing calf raise", "Set 1 of 2"]);
  });
  it("says when every set is done", () => {
    expect(line(running(8))).toEqual(["All sets done"]);
  });
  it("says when the workout has no exercises yet", () => {
    const sheet = { name: "My workout", lines: [] };
    expect(line({ key: "empty", done: 0, at: 0, sheet })).toEqual([
      "No exercises",
    ]);
  });
  it("is absent while no workout is under way", () => {
    expect(line()).toBeUndefined();
  });
});

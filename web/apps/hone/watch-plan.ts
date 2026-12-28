import type { LoadUnit, Workout } from "../../../src/training/away/workout";
import {
  doseText,
  measure,
  movementFor,
  nextSet,
  repeatSheet,
  target,
} from "../../../src/training/away/workout";
import type { Point, Scene } from "../../../src/training/motion";
import { activity, groupLabel } from "../../../src/training/practice";
import { goaliePace } from "../../../src/training/summary";
import type {
  Interval,
  RinkMap,
  RouteMark,
  WatchOffer,
} from "../../../src/training/watch";
import { at, layout, leadOf } from "./lesson/geometry";
import { markerNumber, rinkCue } from "./lesson/jersey";

export type IceStep = { i: number; count: number };
export type IceRequest = {
  title: string;
  goalie: boolean;
  stages: IceStep[];
  skill?: string;
};
export function iceSession(
  title: string,
  drills: number[],
  people: number,
  goalie: boolean,
): IceRequest {
  return { title, goalie, stages: drills.map((i) => ({ i, count: people })) };
}
function map(scene: Scene, self?: string): RinkMap {
  const { box, actors } = layout(scene, false);
  // Send the authored turns, in feet, once. The watch draws the same part
  // of the rink without a web view, images, player names or a roster.
  const routes = actors.map(({ id, frames }): RouteMark => {
    const label = markerNumber(scene, id, { self }) ?? id.replace(/^-/, "");
    const role =
      id === "p"
        ? "puck"
        : id.startsWith("-")
          ? "opponent"
          : id === "G"
            ? "goalie"
            : id === leadOf(scene)
              ? "lead"
              : "partner";
    const points = frames.flatMap(([, x, y], index): Point[] => {
      const prior = frames[index - 1];
      return prior && prior[1] === x && prior[2] === y ? [] : [[x, y]];
    });
    const off = scene.exit?.[0] === id ? scene.exit[1] + 2 : undefined;
    return {
      points,
      label,
      role,
      read: at(frames, scene.decision),
      exit:
        off === undefined || off >= 100
          ? undefined
          : off < scene.decision
            ? 1
            : 2,
    };
  });
  return {
    crop: [box.x, box.y, box.width, box.height],
    routes,
    beats: scene.beats.map((cue) => rinkCue(cue, scene, { self })),
    cones: scene.cones,
  };
}
export function iceOffer(
  { title, goalie, stages, skill }: IceRequest,
  self?: string,
): WatchOffer {
  const cards = stages.map(({ i, count }) => {
    const x = activity(i, count, goalie);
    const scene = x.pair.show;
    const drawing = map(scene, self);
    const cue = drawing.beats[1] ?? x.target;
    const setup = [
      groupLabel(count, goalie),
      goalie && goaliePace(i)?.toLowerCase(),
      x.gear.toLowerCase(),
    ]
      .filter(Boolean)
      .join(", ");
    // One name for a player: the number on the sweater, else the letter.
    const say = (text: string) => rinkCue(text, scene, { self });
    const read = [...(skill ? [skill] : []), ...x.steps.map(say)];
    // What to mend only says the steps again.
    const steps = [say(x.setup), ...read, say(x.target)];
    const starts = [1, 1 + read.length];
    return { title: x.title, setup, cue, steps, starts, map: drawing };
  });
  const intervals = stages.map(({ i, count }, card) => {
    const x = activity(i, count, goalie);
    return { card, seconds: x.minutes * 60, rest: 0, target: x.target };
  });
  return {
    title,
    cards,
    intervals,
    recipe: {
      kind: "hockey",
      goalie,
      drills: stages.map((s) => s.i),
      counts: stages.map((s) => s.count),
    },
  };
}
export function strengthOffer(
  sheet: Workout & { id?: string },
  unit: LoadUnit,
  title?: string,
  skill?: { title: string; cue: string },
): WatchOffer {
  const copy = repeatSheet(sheet);
  const cards = copy.lines.map((line) => {
    const x = movementFor(line.id);
    return {
      title: x.title,
      setup: x.equipment === "None" ? "No equipment" : x.equipment,
      cue: x.target,
      eachSide: measure(x).sides || undefined,
      steps: [
        x.setup,
        ...x.steps,
        ...(x.focus === skill?.title ? [skill.cue] : []),
        x.fix,
      ],
      starts: [1],
    };
  });
  const lines = copy.lines.map(({ id, sets, rest, pair }) => ({
    id,
    sets: sets.map(target),
    rest,
    pair,
  }));
  const intervals: Interval[] = [];
  let next = nextSet(copy);
  while (next) {
    const { index: card, n, set, line } = next;
    const x = movementFor(line.id);
    const { timed, sides } = measure(x);
    const target = [
      `Set ${n} of ${line.sets.length}`,
      set.kind === "Working" ? undefined : set.kind,
      doseText(x, set, unit),
    ]
      .filter(Boolean)
      // A watch that has the app reads the kind of the set between these dots.
      .join(" · ");
    set.order = intervals.length + 1;
    next = nextSet(copy);
    const rest =
      !next || (line.pair && next.index === card + 1) ? 0 : line.rest;
    intervals.push({
      card,
      target,
      seconds: timed ? set.value * (sides ? 2 : 1) : 0,
      rest,
    });
  }
  return {
    title:
      title ?? ((cards.length === 1 ? cards[0]?.title : "") || "TrainAway"),
    cards,
    intervals,
    unit,
    recipe: { kind: "strength", lines, name: title, saved: sheet.id },
  };
}

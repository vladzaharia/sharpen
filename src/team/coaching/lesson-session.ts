import { type ExerciseId, exerciseIds } from "../../training/away/catalog";
import { workouts } from "../../training/away/presets";
import { quickSessions, session } from "../../training/sessions";
import { ratingFor, validSetup, variantId } from "../../training/summary";
import type { Lesson } from "./lessons";

function validLessonSetup({ i, count, net, detail }: Lesson["ice"]) {
  return validSetup(i, count, net) && detail === count + (net ? "g" : "s");
}

// Each row is keyed by the drill a learner needs to complete. Partners
// rotate on single-lane drills. Keep the same group for every step.
type Sequences = Partial<
  Record<number, ReturnType<typeof session> | ReturnType<typeof sequence>>
>;

function sequence(
  title: string,
  ...drills: [number, number] | [number, number, number]
) {
  return { title, drills };
}

const entry = sequence("Blue line timing", 2, 36, 0);
const receive = sequence("Cushion a pass in stride", 14, 2);
const handles = sequence("Close puck control", 8, 9);
const stops = sequence("Stops and turns", 16, 17);
const skaters: Sequences = {
  0: entry,
  1: sequence("Choose a corner exit", 8, 3, 1),
  2: receive,
  3: sequence("Protect the puck on turns", 9, 3),
  4: sequence("Time the outlet catch", 2, 4),
  5: sequence("Recover through the middle", 16, 5),
  6: sequence("Shoot from the catch", 2, 6),
  7: sequence("Pass from below the goal line", 12, 7),
  8: handles,
  9: handles,
  10: sequence("Weave with the puck", 17, 10),
  11: sequence("Fake and pull across", 8, 11),
  12: sequence("Pass to a teammate’s blade", 12, 7),
  13: sequence("Passing in stride", 12, 13, 2),
  14: receive,
  15: sequence("Catch off the boards", 14, 15),
  16: stops,
  17: stops,
  18: sequence("Link turns on both edges", 17, 18),
  19: sequence("Stop forward and backward", 16, 19),
  20: sequence("Turn into backward skating", 19, 20),
  21: sequence("Start and brake", 16, 21),
  22: sequence("Build up to crossovers", 17, 18, 22),
  23: sequence("Stop and push off", 16, 21, 23),
  24: sequence("Pass and get open", 2, 24, 27),
  25: sequence("Back up inside the lane", 19, 25),
  26: sequence("Time the return pass", 2, 24, 26),
  27: sequence("Support from behind", 2, 27),
  32: sequence("Guard the passing lane", 12, 32),
  34: sequence("Protect the near post", 7, 34),
  35: sequence("Defend and clear wide", 34, 35),
  36: entry,
  37: sequence("Read the reverse call", 14, 37),
  38: sequence("Cover before changing", 5, 38),
  39: sequence("Protect the slot", 34, 39),
};

// A self-pass can't test a passer's timing. A third skater can give the
// retriever two real options, or trail both wings on an entry.
const setups: Record<string, Sequences> = {
  "1s": {
    0: sequence("Carry across the blue line", 4, 0),
    1: sequence("Pass out of the corner", 12, 1),
    2: sequence("Catch a bank on the move", 14, 15, 2),
    4: sequence("Scan before pickup", 1, 4),
    6: sequence("Low shot placement", 12, 6),
    12: quickSessions[12],
    13: sequence("Pass through a gate", 12, 13),
    14: quickSessions[12],
    19: quickSessions[13],
    23: quickSessions[0],
    35: sequence("Sweep a loose puck wide", 12, 35),
  },
  "2s": {
    2: quickSessions[4],
    24: quickSessions[4],
    25: quickSessions[3],
  },
  "3s": {
    1: sequence("Low and wall outlets", 8, 3, 1),
    27: sequence("Enter with a trailer", 2, 0, 27),
    32: sequence("Guard the passing lane", 32, 39),
    33: quickSessions[8],
  },
  // Progress from a visible puck to a screen, or a single save to a
  // second chance. Never add shots to a no-shot read.
  "1g": { 29: quickSessions[9] },
  "2g": {
    30: sequence("Control the first rebound", 44, 30),
    44: quickSessions[18],
    45: sequence("Stay square to the puck", 29, 45),
    47: sequence("Match the approach", 28, 45, 47),
    59: quickSessions[27],
    60: quickSessions[28],
    62: sequence("Close the short side", 40, 46, 62),
  },
  "3g": {
    7: sequence("Hold the post until release", 40, 46, 7),
    31: sequence("Set after a cross-ice pass", 45, 7, 31),
    48: sequence("Find the puck through traffic", 45, 48),
    50: sequence("Read the rim and pass", 40, 46, 50),
    51: sequence("Set for the second shot", 45, 30, 51),
    64: sequence("Stop on the return pass", 45, 65, 64),
    65: sequence("Move from low to high", 45, 65),
    66: sequence("Find a lane to the point", 45, 65, 66),
    67: sequence("Read the far side", 45, 64, 67),
    69: sequence("Call and play the outlet", 63, 50, 69),
  },
};

export function lessonSession({
  ice,
}: Pick<Lesson, "ice">): ReturnType<typeof session> | undefined {
  if (!ice || !validLessonSetup(ice)) return;
  const { i, count, net, detail } = ice;
  const plan = setups[detail]?.[i] ?? (net ? undefined : skaters[i]);
  if (
    !plan?.drills.includes(i) ||
    !plan.drills.every((d) => validSetup(d, count, net))
  )
    return;
  const basics =
    "setup" in plan
      ? plan.setup.basics
      : plan.drills.every(
          (d) =>
            ratingFor({ idKey: variantId(d, count, net) ?? `d${d}` }).basic,
        );
  return session(plan.title, count, [...plan.drills], { goalie: net, basics });
}

// Prefer a beginner, equipment-free preset where the exercise allows it.
// A preset for the same skill alone would not count towards this focus.
const presets: Partial<Record<ExerciseId, string>> = {
  squat: "steady-start",
  "single-leg-balance": "steady-edges",
  "side-lunge": "edge-control",
  "band-press": "pass-control",
  "split-squat": "lateral-drive",
  "single-leg-hinge": "edge-control",
  "reverse-lunge": "pass-control",
  "shoulder-tap": "edge-control",
  "calf-raise": "steady-start",
  "wide-squat": "set-position",
  "band-abduction": "stance-band",
  "band-rotation": "glove-height",
  "bridge-march": "crease-control",
  "bird-dog": "tracking-reset",
  shuffle: "crease-control",
  "wall-push-up": "glove-blocker",
  "crease-step": "crease-basics",
  "post-close": "post-travel",
  "return-track": "post-travel",
  "screen-peek": "screen-check",
  "low-sweep": "puck-options",
  "outlet-turn": "puck-options",
};

export function lessonWorkout({
  ice,
  away,
}: Pick<Lesson, "away" | "ice">): string | undefined {
  if (!ice || !validLessonSetup(ice) || !Number.isInteger(away)) return;
  const target = exerciseIds[away];
  if (!target) return;
  const role = ice.net ? "goalie" : "skater";
  return workouts.find(
    (w) =>
      w.id === presets[target] &&
      w.role === role &&
      w.exercises.includes(target),
  )?.id;
}

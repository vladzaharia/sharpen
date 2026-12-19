import type { Exercise, ExerciseId } from "./catalog";

export type Workout = {
  id: string;
  role: Exercise["role"];
  title: string;
  minutes: number;
  exercises: ExerciseId[];
};

export const workouts: Workout[] = [
  {
    id: "steady-start",
    role: "skater",
    title: "First strides",
    minutes: 15,
    exercises: ["squat", "calf-raise", "bridge", "dead-bug"],
  },
  {
    id: "edge-control",
    role: "skater",
    title: "Edge control",
    minutes: 18,
    exercises: [
      "single-leg-balance",
      "side-lunge",
      "single-leg-hinge",
      "shoulder-tap",
    ],
  },
  {
    id: "lateral-drive",
    role: "skater",
    title: "Lateral drive",
    minutes: 20,
    exercises: ["skater-bound", "split-squat", "hip-hinge", "push-up"],
  },
  {
    id: "jump-and-drive",
    role: "skater",
    title: "Quick starts",
    minutes: 20,
    exercises: ["squat-jump", "reverse-lunge", "step-up", "bridge"],
  },
  {
    id: "stride-strength",
    role: "skater",
    title: "Stride strength",
    minutes: 20,
    exercises: [
      "goblet-squat",
      "romanian-deadlift",
      "dumbbell-row",
      "suitcase-march",
    ],
  },
  {
    id: "puck-battles",
    role: "skater",
    title: "Puck battles",
    minutes: 20,
    exercises: [
      "rear-foot-squat",
      "floor-press",
      "hammer-curl",
      "farmer-carry",
    ],
  },
  {
    id: "pass-control",
    role: "skater",
    title: "Passing from a turn",
    minutes: 18,
    exercises: ["band-walk", "band-press", "band-row", "reverse-lunge"],
  },
  {
    id: "set-position",
    role: "goalie",
    title: "Set for the shot",
    minutes: 15,
    exercises: ["wide-squat", "wall-sit", "bent-knee-raise", "bird-dog"],
  },
  {
    id: "crease-control",
    role: "goalie",
    title: "Crease control",
    minutes: 15,
    exercises: ["shuffle", "reach-back", "bridge-march", "front-plank"],
  },
  {
    id: "hip-control",
    role: "goalie",
    title: "Hip control",
    minutes: 18,
    exercises: ["clamshell", "inner-leg-lift", "outer-leg-lift", "side-plank"],
  },
  {
    id: "rebound-recovery",
    role: "goalie",
    title: "Recover for a rebound",
    minutes: 20,
    exercises: [
      "lateral-hop",
      "lateral-step-up",
      "heel-tap",
      "single-leg-bridge",
    ],
  },
  {
    id: "glove-blocker",
    role: "goalie",
    title: "Glove and blocker",
    minutes: 15,
    exercises: ["wall-slide", "wall-push-up", "band-rotation", "band-pull"],
  },
  {
    id: "crease-power",
    role: "goalie",
    title: "Strength in the crease",
    minutes: 20,
    exercises: [
      "weighted-lunge",
      "offset-squat",
      "half-kneeling-press",
      "bird-dog",
    ],
  },
  {
    id: "post-push",
    role: "goalie",
    title: "Push off the post",
    minutes: 18,
    exercises: ["band-abduction", "band-clam", "ball-squeeze", "bridge-march"],
  },
];

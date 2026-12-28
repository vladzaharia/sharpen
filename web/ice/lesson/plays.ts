import type { Scene } from "../../../src/training/motion";
import { validScene } from "../../apps/hone/lesson/geometry";

export const lessonColors = {
  focus: { primary: "#ce1936", secondary: "#10203b" },
  teammate: { primary: "#133c67", secondary: "#f7f9fb" },
  opponent: { primary: "#f7f9fb", secondary: "#133c67" },
} as const;

// The switches use the same small catalogue as the motion sampler. An actor
// faces along the rink in degrees (+x east, +y north). Contacts are closed
// [catch, release] intervals in the original lesson's percent clock.
export type Part = {
  face: readonly [percent: number, degrees: number][];
  shoots: "left" | "right";
  controls?: readonly [catchAt: number, releaseAt: number][];
  move: "glide" | "stride" | "backward" | "shuffle";
  foot?: "left" | "right";
};

type Script = {
  bearing: number;
  duration: number;
  decision: number;
  parts: Record<string, Part>;
};

const gate = (release: number): Script => ({
  bearing: 33,
  duration: 6,
  decision: release,
  parts: {
    A: {
      move: "glide",
      face: [[0, 0]],
      shoots: "right",
      controls: [[0, release]],
    },
  },
});

const cut = (returns: boolean): Script => ({
  bearing: 19,
  duration: 6,
  decision: 49,
  parts: {
    A: {
      move: returns ? "stride" : "glide",
      face: [
        [0, 0],
        [11, 2],
        [27, 26],
        [42, 20],
        [66, 2],
        [78, 5],
        [96, 28],
      ],
      shoots: "right",
      controls: returns
        ? [
            [0, 11],
            [74, 100],
          ]
        : [[0, 11]],
    },
    B: {
      move: "glide",
      face: [
        [0, 84],
        [32, 87],
        [42, 41],
        [49, 19],
        [70, -12],
        [94, -25],
      ],
      shoots: "left",
      foot: "left",
      controls: [[32, returns ? 49 : 100]],
    },
    C: {
      move: "backward",
      face: [
        [0, 165],
        [38, 161],
        [60, 189],
        [82, 185],
      ],
      shoots: "right",
    },
  },
});

const two = (stopped: boolean): Script => ({
  bearing: 24,
  duration: 5,
  decision: 67,
  parts: {
    A: {
      move: "stride",
      face: [
        [0, -7],
        [8, -7],
        [28, 17],
        [46, 4],
        [62, stopped ? -6 : -34],
        [74, -8],
        [96, 0],
      ],
      shoots: "right",
      controls: [
        [0, 8],
        [67, 100],
      ],
    },
    B: {
      move: "glide",
      face: [[0, 85]],
      shoots: "left",
      controls: [[30, 46]],
    },
  },
});

const post: Script = {
  bearing: 27,
  duration: 6,
  decision: 36,
  parts: {
    A: {
      move: "glide",
      face: [
        [0, -25],
        [36, -28],
        [53, -38],
      ],
      shoots: "right",
      controls: [[0, 36]],
    },
    B: {
      move: "glide",
      face: [
        [0, 158],
        [34, 153],
      ],
      shoots: "right",
      controls: [[76, 100]],
    },
    G: {
      move: "shuffle",
      face: [
        [0, 105],
        [36, 102],
        [46, 76],
        [56, 16],
        [66, -15],
        [76, -28],
      ],
      shoots: "left",
    },
  },
};

const plays: Record<string, Script> = {
  "d13-show": gate(40),
  "d13-avoid": gate(54),
  "d24-show": cut(true),
  "d24-avoid": cut(false),
  "c24-show": two(false),
  "c24-avoid": two(true),
  "d7-show": post,
  "d7-avoid": post,
  "press2-show": {
    bearing: 17,
    duration: 8,
    decision: 32,
    parts: {
      D: {
        move: "glide",
        face: [
          [0, 29],
          [34, 16],
          [55, 1],
        ],
        shoots: "left",
        controls: [[0, 40]],
      },
      C: {
        move: "stride",
        face: [
          [0, 100],
          [40, 42],
          [58, -5],
        ],
        shoots: "right",
      },
      "1": {
        move: "backward",
        face: [
          [0, 165],
          [52, 182],
        ],
        shoots: "right",
      },
      "2": {
        move: "backward",
        face: [
          [0, 192],
          [52, 165],
        ],
        shoots: "left",
        foot: "left",
      },
      W: {
        move: "stride",
        face: [
          [0, 97],
          [27, 79],
          [42, 33],
          [62, -12],
          [100, -10],
        ],
        shoots: "left",
        controls: [[62, 100]],
      },
    },
  },
};

// Goalie counters use the same feeder routes with the other team's sign.
// Keep the sign on the actor and use the bare role only for choreography.
export const partOf = (id: string) => id.replace(/^-/, "");

export function scriptFor(scene: Scene) {
  const script = plays[scene.asset];
  if (
    !script ||
    scene.duration !== script.duration ||
    scene.decision !== script.decision ||
    !validScene(scene) ||
    !scene.tracks.p
  )
    return;
  const ids = Object.keys(scene.tracks)
    .filter((id) => id !== "p")
    .map(partOf);
  if (
    ids.length === Object.keys(script.parts).length &&
    new Set(ids).size === ids.length &&
    ids.every((id) => Object.hasOwn(script.parts, id))
  )
    return script;
}

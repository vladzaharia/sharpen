import { goalieMotion } from "./goalie-motion";
import type { Pair, Scene, Track } from "./motion";
import { asTheirs } from "./scene";

// Use the exact practice demonstration so the player can rehearse the
// decision they paused on. Each comparison keeps a stable lesson key.
function fromPractice(
  key: string,
  drill: 60 | 62 | 69,
  transfer: string,
  theirs: string[] = [],
): Pair {
  const pair = goalieMotion[`d${drill}` as const];
  return {
    drill,
    transfer,
    show: { ...asTheirs(pair.show, theirs), asset: `${key}-show` },
    avoid: { ...asTheirs(pair.avoid, theirs), asset: `${key}-avoid` },
  };
}

function rim(cover: boolean): Scene {
  const wing: Track = [
    [0, 38, 66],
    [40, 31, 63],
    [65, 32, 61],
    [100, 47, 61],
  ];
  const puck: Track = [
    [0, 46, 1],
    [14, 28, 1],
    [22, 16, 4],
    [30, 7, 12],
    [40, 1, 27],
    [51, 1, 42],
    [54, 3, 47],
    [62, 4, 48],
  ];
  return {
    asset: cover ? "scout16-show" : "scout16-avoid",
    title: cover ? "Hold the far lane" : "Both forwards chase the rim",
    role: "Second forechecker",
    focus: "F2",
    view: [-2, -2, 66, 76],
    duration: 7,
    decision: 62,
    tracks: {
      "-G": [
        [0, 14, 42.5],
        [20, 12, 46],
        [34, 9, 50],
        [51, 5, 49],
        [70, 5, 49],
        [95, 11, 48],
        [100, 13, 45],
      ],
      "-W": wing,
      F1: [
        [0, 44, 9],
        [29, 23, 10],
        [50, 10, 23],
        [77, 5, 34],
        [100, 7, 40],
      ],
      F2: cover
        ? [
            [0, 48, 42],
            [32, 37, 49],
            [62, 27, 53],
            [83, 25, 57],
            [100, 29, 58],
          ]
        : [
            [0, 48, 42],
            [32, 34, 34],
            [62, 18, 27],
            [83, 11, 32],
            [100, 9, 38],
          ],
      p: cover
        ? [...puck, [83, 24, 56], [100, 27, 57]]
        : [...puck, [85, 40, 61], [100, 47, 61]],
    },
    beats: cover
      ? [
          "The rim travels behind the net. F1 follows.",
          "As their goalie stops it, F2 checks the far wing.",
          "F2 closes the passing lane from inside.",
        ]
      : [
          "F1 has the near side.",
          "F2 follows F1 toward the same corner.",
          "The goalie can pass to the far wing in space.",
        ],
  };
}

function middle(cut: boolean): Scene {
  return {
    asset: cut ? "scout17-show" : "scout17-avoid",
    title: cut ? "Arrive for a second touch" : "Watch from the wall",
    role: "Passer",
    focus: "A",
    view: [6, 16, 54, 51],
    duration: 6,
    decision: 56,
    tracks: {
      "-G": [
        [0, 16, 39],
        [30, 16, 43],
        [50, 15, 44],
        [67, 15, 44],
        [100, 15, 41],
      ],
      A: cut
        ? [
            [0, 38, 22],
            [18, 35, 25],
            [52, 29, 32],
            [79, 24, 38],
            [100, 23, 39],
          ]
        : [
            [0, 38, 22],
            [18, 35, 25],
            [56, 32, 24],
            [100, 29, 27],
          ],
      B: [
        [0, 43, 57],
        [39, 35, 53],
        [51, 32, 52],
        [100, 24, 51],
      ],
      "-D": [
        [0, 29, 60],
        [48, 24, 52],
        [82, 21, 43],
        [100, 23, 40],
      ],
      p: [
        [0, 38, 23],
        [17, 35, 26],
        [39, 34, 52],
        [48, 32, 51],
        [57, 16, 44],
        [79, 23, 39],
        [100, 23, 39],
      ],
    },
    beats: cut
      ? [
          "A passes into B’s shooting lane.",
          "A cuts inside as the shot reaches the goalie.",
          "A arrives at a loose puck outside the crease.",
        ]
      : [
          "A passes to B.",
          "A stays on the wall during the shot.",
          "The defender gets to the loose puck first.",
        ],
  };
}

export const goalieReads: Record<string, Pair> = {
  postSeal: fromPractice(
    "postSeal",
    62,
    "Check the near skate against the post before calling for the low shot.",
    ["A"],
  ),
  steer: fromPractice(
    "steer",
    60,
    "Use a slow feed to check the angle of the blade. Watch which side of the gate the puck crosses.",
    ["A"],
  ),
  goaliePass: fromPractice(
    "goaliePass",
    69,
    "Look for an open blade before passing. Count a clean catch separately from a good choice.",
  ),
  scout16: {
    drill: 32,
    show: rim(true),
    avoid: rim(false),
    watch: "Watch for a goalie who leaves the crease to stop a rim.",
    counter: "Let one teammate approach. Take away the far outlet from inside.",
    fallback: "If the puck runs through, stay inside the far wing.",
    opportunity: "A rim passes behind the net with both exits in view.",
  },
  scout17: {
    drill: 24,
    show: middle(true),
    avoid: middle(false),
    watch: "Follow the first rebound off their goalie.",
    counter: "Cut toward an open lane between the dots. Keep the stick low.",
    fallback: "If the puck goes wide, show a target for a return pass.",
    opportunity: "A loose rebound stays in view in front of the net.",
  },
};

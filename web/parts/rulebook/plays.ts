/** Rules played out on the ice, seen from above. In feet from center ice: x along the rink with the attack to the left, y across it. */

type Point = [x: number, y: number];
type Step = [second: number, x: number, y: number];
export type Road = Step[];
export type PlayCase = {
  name: string;
  /** Where each jersey is, by its number. */
  us?: Record<string, Road>;
  them?: Record<string, Road>;
  puck?: Road;
  /** The second of the whistle. */
  call?: number;
  /** The second from which it is plain that play goes on. */
  ok?: number;
  marks?: [second: number, name: string][];
  /** Words beside a jersey or a place, from a second on. */
  tag?: { at: string | Point; says: string; from: number };
  /** Face-off spots that light at the end. */
  dots?: Point[];
  zone?: { box: [x: number, y: number, w: number, h: number]; name: string };
};
export type Play = {
  /** What is seen: x, y, width and height. */
  cam: [x: number, y: number, w: number, h: number];
  seconds: number;
  /** How large jerseys and lines are on it. */
  scale?: "small" | "big";
  cases: PlayCase[];
};

export type PlayName =
  | "offside"
  | "carrier"
  | "tagup"
  | "icing"
  | "handpass"
  | "line"
  | "crease"
  | "zones"
  | "dots"
  | "area";

export const PLAYS: Record<PlayName, Play> = {
  offside: {
    cam: [-52, -21, 48, 37],
    seconds: 3.2,
    cases: [
      {
        name: "Offside",
        us: {
          "8": [
            [0, -9, -9],
            [1.3, -25.5, -10],
            [2.3, -40, -8],
            [3.2, -41, -8],
          ],
          "9": [
            [0, -5, 9],
            [1.6, -11, 9],
            [3.2, -20, 6],
          ],
        },
        puck: [
          [0, -9, 11.4],
          [1.5, -14.6, 11.4],
          [2.3, -27, 0],
          [2.6, -31, -3],
        ],
        call: 2.3,
        marks: [
          [1.3, "Skates in"],
          [2.3, "Puck in"],
        ],
        tag: { at: "8", says: "In before the puck", from: 2.3 },
      },
      {
        name: "Onside",
        us: {
          "8": [
            [0, -9, -9],
            [1.5, -23, -10],
            [2.3, -25.4, -9.4],
            [3.2, -42, -7],
          ],
          "9": [
            [0, -5, 9],
            [1.6, -11, 9],
            [3.2, -20, 6],
          ],
        },
        puck: [
          [0, -9, 11.4],
          [1.5, -14.6, 11.4],
          [2.3, -27, 0],
          [2.9, -40, -4],
          [3.2, -44, -5],
        ],
        ok: 2.3,
        marks: [
          [1.5, "Waits"],
          [2.3, "Puck in"],
        ],
        tag: { at: "8", says: "On the line", from: 1.5 },
      },
    ],
  },
  carrier: {
    cam: [-52, -21, 48, 37],
    seconds: 3,
    cases: [
      {
        name: "Onside",
        us: {
          "8": [
            [0, -9, -3],
            [1.4, -24, -3],
            [1.9, -32, -4],
            [3, -44, -3],
          ],
        },
        puck: [
          [0, -4, 1.5],
          [1.4, -19, 1.5],
          [1.9, -27, 1.5],
          [3, -48, 1.5],
        ],
        ok: 1.9,
        marks: [
          [1.4, "Skates in"],
          [1.9, "Puck in"],
        ],
        tag: { at: "8", says: "Had the puck all along", from: 1.5 },
      },
    ],
  },
  tagup: {
    cam: [-62, -21, 58, 39],
    seconds: 5,
    cases: [
      {
        name: "Tag up",
        us: {
          "8": [
            [0, -8, -9],
            [1, -31, -10],
            [2, -40, -8],
            [3.4, -25.4, -9],
            [3.9, -25.4, -9],
            [5, -46, -6],
          ],
          "9": [
            [0, 4, 9],
            [1.2, -10, 9],
            [5, -20, 8],
          ],
        },
        them: {
          "44": [
            [0, -44, 4],
            [2.4, -54, 6],
            [5, -55, 6],
          ],
        },
        puck: [
          [0, 1, 11],
          [1.1, -13, 11],
          [1.8, -36, 4],
          [2.5, -56, 9],
          [5, -58, 8],
        ],
        ok: 3.4,
        marks: [
          [1.8, "Arm up"],
          [3.4, "All clear"],
        ],
        tag: { at: "8", says: "Back to the line", from: 3.2 },
      },
      {
        name: "Offside",
        us: {
          "8": [
            [0, -8, -9],
            [1, -31, -10],
            [2, -40, -6],
            [3, -51, 2],
            [5, -52, 2],
          ],
          "9": [
            [0, 4, 9],
            [1.2, -10, 9],
            [5, -20, 8],
          ],
        },
        them: {
          "44": [
            [0, -44, 4],
            [2.4, -54, 6],
            [5, -55, 6],
          ],
        },
        puck: [
          [0, 1, 11],
          [1.1, -13, 11],
          [1.8, -36, 4],
          [2.5, -56, 9],
          [5, -58, 8],
        ],
        call: 3,
        marks: [
          [1.8, "Arm up"],
          [3, "Goes for it"],
        ],
        tag: { at: "8", says: "Pressures the puck", from: 3 },
      },
    ],
  },
  icing: {
    cam: [-101, -44, 202, 88],
    seconds: 3.4,
    scale: "small",
    cases: [
      {
        name: "Icing",
        us: {
          "4": [
            [0, 34, 16],
            [3.4, 26, 14],
          ],
          "8": [
            [0, 8, -14],
            [3.4, -40, -20],
          ],
        },
        them: {
          "44": [
            [0, -20, 20],
            [3.4, -60, 6],
          ],
        },
        puck: [
          [0, 31, 18],
          [0.4, 28, 18],
          [2.6, -90.4, 26],
          [2.8, -92, 26],
        ],
        call: 2.6,
        marks: [
          [0.4, "Shot"],
          [2.6, "Over the line"],
        ],
        tag: { at: [69, 0], says: "Face-off here", from: 2.6 },
        dots: [
          [69, 22],
          [69, -22],
        ],
      },
      {
        name: "Waved off",
        us: {
          "4": [
            [0, 34, 16],
            [3.4, 26, 14],
          ],
        },
        them: {
          "44": [
            [0, -44, 34],
            [1.6, -58, 32],
            [3.4, -66, 24],
          ],
        },
        puck: [
          [0, 31, 18],
          [0.4, 28, 18],
          [2.6, -90.4, 26],
          [3.4, -94, 24],
        ],
        ok: 2.6,
        marks: [
          [0.4, "Shot"],
          [2.6, "Play on"],
        ],
        tag: { at: "44", says: "Let it go by", from: 1.5 },
      },
      {
        name: "Past center",
        us: {
          "4": [
            [0, 6, 16],
            [0.6, -5, 16],
            [3.4, -16, 14],
          ],
        },
        them: {
          "44": [
            [0, -20, -20],
            [3.4, -66, 6],
          ],
        },
        puck: [
          [0, 3, 18],
          [0.6, -8, 18],
          [2.6, -90.4, 26],
          [3.4, -94, 24],
        ],
        ok: 2.6,
        marks: [
          [0.6, "Shot"],
          [2.6, "Play on"],
        ],
        tag: { at: "4", says: "Over the red line", from: 0.6 },
      },
      {
        name: "Short-handed",
        us: {
          "4": [
            [0, 34, 16],
            [3.4, 26, 14],
          ],
        },
        them: {
          "16": [
            [0, 14, -14],
            [3.4, -30, -14],
          ],
          "21": [
            [0, 26, 0],
            [3.4, -10, 4],
          ],
          "44": [
            [0, -10, 20],
            [3.4, -58, 10],
          ],
        },
        puck: [
          [0, 31, 18],
          [0.4, 28, 18],
          [2.6, -90.4, 26],
          [3.4, -94, 24],
        ],
        ok: 2.6,
        marks: [
          [0.4, "Shot"],
          [2.6, "Play on"],
        ],
        tag: { at: "4", says: "A skater down", from: 0.4 },
      },
    ],
  },
  handpass: {
    cam: [-6, -30, 102, 60],
    seconds: 2.6,
    scale: "small",
    cases: [
      {
        name: "Your zone",
        us: {
          "4": [
            [0, 80, -10],
            [2.6, 78, -8],
          ],
          "7": [
            [0, 62, 20],
            [1.8, 50, 14],
            [2.6, 44, 12],
          ],
        },
        puck: [
          [0, 77, -8],
          [0.5, 77, -8],
          [1.8, 53, 12],
          [2.6, 40, 13],
        ],
        ok: 1.8,
        marks: [
          [0.5, "Hand"],
          [1.8, "Teammate"],
        ],
        tag: { at: "7", says: "Play on", from: 1.8 },
      },
      {
        name: "Outside it",
        us: {
          "4": [
            [0, 50, -10],
            [2.6, 46, -8],
          ],
          "7": [
            [0, 24, 18],
            [1.8, 10, 12],
            [2.6, 8, 11],
          ],
        },
        puck: [
          [0, 47, -8],
          [0.5, 47, -8],
          [1.8, 13, 10],
          [2, 12, 10],
        ],
        call: 1.8,
        marks: [
          [0.5, "Hand"],
          [1.8, "Teammate"],
        ],
        tag: { at: "7", says: "Whistle", from: 1.8 },
      },
    ],
  },
  line: {
    cam: [-96, -6.4, 17, 12.4],
    seconds: 2,
    scale: "big",
    cases: [
      {
        name: "No goal",
        puck: [
          [0, -80, 3],
          [1.2, -88.8, -0.4],
          [2, -89, -0.5],
        ],
        ok: 1.2,
        marks: [[1.2, "On the line"]],
        tag: { at: [-89, -3.6], says: "On the line", from: 1.2 },
      },
      {
        name: "Goal",
        puck: [
          [0, -80, 3],
          [1.4, -90.7, -1],
          [2, -91.2, -1.2],
        ],
        ok: 1.4,
        marks: [[1.4, "All of it over"]],
        tag: { at: [-89, -3.6], says: "All of it over", from: 1.4 },
      },
    ],
  },
  crease: {
    cam: [-97, -14, 34, 28],
    seconds: 2.8,
    cases: [
      {
        name: "Whistle",
        us: {
          "8": [
            [0, -66, -10],
            [1.2, -83, -3],
            [2.8, -84, -2.6],
          ],
          "9": [
            [0, -64, 10],
            [2.8, -70, 9],
          ],
        },
        them: {
          "30": [
            [0, -87.6, 0],
            [2.8, -87.6, 0.4],
          ],
        },
        puck: [
          [0, -67, 11],
          [1.8, -72, 9.6],
          [2.8, -72.4, 9.4],
        ],
        call: 1.2,
        marks: [[1.2, "In the crease"]],
        tag: { at: "8", says: "In before the puck", from: 1.2 },
      },
      {
        name: "Goal counts",
        us: {
          "8": [
            [0, -66, -10],
            [1.2, -77, -5],
            [2.8, -83, -3],
          ],
          "9": [
            [0, -64, 10],
            [2.8, -70, 9],
          ],
        },
        them: {
          "30": [
            [0, -87.6, 0],
            [2.8, -87, 2.6],
          ],
        },
        puck: [
          [0, -67, 11],
          [1, -70, 9.6],
          [1.5, -85, -0.4],
          [1.9, -90.8, -1.4],
          [2.8, -91.2, -1.4],
        ],
        ok: 1.9,
        marks: [
          [1.5, "Puck in first"],
          [1.9, "Goal"],
        ],
        tag: { at: "8", says: "After the puck", from: 1.7 },
      },
    ],
  },
  zones: {
    cam: [-101, -44, 202, 88],
    seconds: 0,
    scale: "small",
    cases: [
      {
        name: "Defending",
        zone: { box: [25.5, -42.5, 74.5, 85], name: "Your end" },
      },
      {
        name: "Neutral",
        zone: { box: [-25.5, -42.5, 51, 85], name: "Neutral ice" },
      },
      {
        name: "Attacking",
        zone: { box: [-100, -42.5, 74.5, 85], name: "Their end" },
      },
    ],
  },
  dots: {
    cam: [-101, -44, 202, 88],
    seconds: 0,
    scale: "small",
    cases: [
      { name: "Center", dots: [[0, 0]] },
      {
        name: "Neutral",
        dots: [
          [-20, 22],
          [-20, -22],
          [20, 22],
          [20, -22],
        ],
      },
      {
        name: "End",
        dots: [
          [69, 22],
          [69, -22],
          [-69, 22],
          [-69, -22],
        ],
      },
    ],
  },
  area: {
    cam: [-101, -30, 62, 60],
    seconds: 0,
    cases: [
      { name: "Area", zone: { box: [-99, -22, 30, 44], name: "Goalie's ice" } },
    ],
  },
};

/** USA Hockey's rules with a play, and the case each opens with. */
export const RULE_PLAYS: Record<string, [play: PlayName, first: number]> = {
  offside: ["offside", 0],
  "offside-puck-carrier": ["carrier", 0],
  "delayed-offside": ["tagup", 0],
  "offside-face-off": ["dots", 1],
  icing: ["icing", 0],
  "icing-waved-off": ["icing", 1],
  "shorthanded-icing": ["icing", 3],
  "icing-error": ["dots", 0],
  "hand-pass": ["handpass", 0],
  "case-whole-puck": ["line", 0],
  "goalie-interference": ["crease", 0],
  "rink-zones": ["zones", 0],
  "face-off-location": ["dots", 0],
  "faceoff-reference-center-neutral": ["dots", 0],
  "faceoff-reference-end": ["dots", 2],
  "rink-diagram-full": ["dots", 2],
  "rink-diagram-goalie-areas": ["area", 0],
};

/** Where something on a road is at a second. */
export function placeAt(road: Road, second: number): Point {
  const next = road.findIndex(([at]) => second <= at);
  const [end = [0, 0, 0]] = road.slice(-1);
  const to = road[next] ?? end;
  const from = road[next - 1];
  if (!from || next < 0) return [to[1], to[2]];
  const part = (second - from[0]) / (to[0] - from[0]);
  return [
    from[1] + (to[1] - from[1]) * part,
    from[2] + (to[2] - from[2]) * part,
  ];
}

/** The second a case stands still at: just after the whistle, or the end of the play. */
export const endOf = (play: Play, one: PlayCase) =>
  one.call ? Math.min(play.seconds, one.call + 0.35) : play.seconds;

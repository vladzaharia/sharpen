import type { Metric } from "../../../src/team/coaching/topics";

/** A habit as a coach draws it on the board: one line, its end last, and where
 * its name stands. It says what the habit is, never where one was seen. A sheet
 * of 200 by 85 feet, the club that has the habit plays to the right. */
export type Way = {
  d: string;
  /** The middle of the name. */
  at: readonly [x: number, y: number];
  /** The puck goes there on its own. */
  pass?: true;
};

export const ways: Record<Metric, Way> = {
  // What another club does.
  scout0: {
    d: "M10 61C4 51 4 38 14 29C22 22 27 8.5 42 8.5L80 8.5",
    at: [46, 9],
  },
  scout1: { d: "M80 72C104 79 128 79 154 77", at: [104, 77] },
  scout2: { d: "M181 11L131 31", at: [163, 11.5], pass: true },
  scout3: { d: "M193 60C197 54 196 48 189.5 45.5", at: [175, 65] },
  scout4: { d: "M126 22C142 20 158 28 170 40", at: [134, 21] },
  scout5: { d: "M52 63C62 69 74 72 88 72", at: [57, 67] },
  scout6: { d: "M150 77C168 77 180 66 180 51", at: [158, 77] },
  scout7: { d: "M24 60C60 54 130 50 186 56", at: [84, 53], pass: true },
  scout8: { d: "M102 45C116 48 134 46 146 34", at: [116, 44] },
  scout9: { d: "M60 48C48 56 32 62 25 56C20 51 23 46 30 45", at: [38, 55] },
  scout10: { d: "M92 7C112 5 134 5 143 10C149 14 143 19 136 16", at: [112, 9] },
  scout11: { d: "M166 75L172 33", at: [153, 53], pass: true },
  scout12: { d: "M128 62L184 45", at: [128, 62], pass: true },
  scout13: { d: "M146 5L168 5C184 6 195 18 195.5 38", at: [178, 27] },
  scout14: { d: "M50 26C70 25 96 30 124 30", at: [92, 31] },
  scout15: { d: "M84 67C102 70 122 72 142 70", at: [94, 67.5] },
  scout16: { d: "M16 40C16 31 6 32 4.5 44", at: [36, 31] },
  scout17: { d: "M17 42L44 48", at: [45, 43.5], pass: true },
  // What our own skaters do.
  press1: { d: "M22 60C12 70 28 78 86 77", at: [52, 77] },
  press2: { d: "M20 26C12 14 30 8 86 8", at: [52, 8.5] },
  retrieval: { d: "M18 56L74 63", at: [50, 60], pass: true },
  support: { d: "M66 50C62 38 50 30 34 26", at: [48, 30] },
  touch: { d: "M54 24C62 16 78 14 104 18", at: [80, 18] },
  returning: { d: "M126 47C96 47 60 45 34 43", at: [84, 46] },
  change: { d: "M100 82C98 70 112 64 132 64", at: [112, 69] },
  onTime: { d: "M92 26C112 30 132 30 154 28", at: [114, 28.5] },
  offside: { d: "M98 57C112 55 126 55 142 57", at: [119, 56] },
  finish: { d: "M144 63L186 44", at: [158, 60], pass: true },
  ownClear: { d: "M88 36C120 34 160 32 191 26", at: [150, 40], pass: true },
  // What our goalie does.
  postSeal: { d: "M20 30C15 32 12 34 12 39", at: [38, 24] },
  steer: { d: "M16 46L34 72", at: [42, 66], pass: true },
  goaliePass: { d: "M8 50C20 78 40 78 72 70", at: [58, 77], pass: true },
  goalieSet: { d: "M12 42.5L26 42.5", at: [40, 42] },
  hold: { d: "M52 32L17 41", at: [66, 32], pass: true },
  reset: { d: "M16 38C22 42 22 50 16 54", at: [40, 53] },
};

/** Where a line ends. */
export function endOf(d: string): [x: number, y: number] {
  const [x = 0, y = 0] = (d.match(/-?\d+(\.\d+)?/g) ?? [])
    .slice(-2)
    .map(Number);
  return [x, y];
}

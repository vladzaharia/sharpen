// The moves of hockey as motion the figure can play: how it looks when it is
// done right. Each is written with a few keys and curves (see moves/form.ts).
import { move, type Move } from "./moves/form";
import { GOALIE_MOVES } from "./moves/goalie";
import { SHOOTING } from "./moves/shooting";
import { SKATING } from "./moves/skating";

export type { Move } from "./moves/form";

/** By name in small letters with dashes: "tight-turn". */
export const MOVES: Record<string, Move> = Object.fromEntries(
  [...SKATING, ...SHOOTING, ...GOALIE_MOVES].map((plan) => [plan.name.toLowerCase().replaceAll(" ", "-"), move(plan)]),
);

/**
 * Where a loop's start has gone after so many rounds: feet from the middle of
 * the ice and degrees to the left. A point p of the track stands then at
 * middle + turned(p - middle) + [dx, dy].
 */
export function after(one: Move, rounds: number): { dx: number; dy: number; turn: number } {
  let [dx, dy, turn] = [0, 0, 0];
  for (let k = 0; k < rounds; k++) {
    const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    dx += one.travel[0] * c - one.travel[1] * s;
    dy += one.travel[0] * s + one.travel[1] * c;
    turn += one.turn;
  }
  return { dx, dy, turn };
}

import type { Scene } from "./seen";

/** Everyone a move brought into the picture: who was moved, where he was and
 * whoever a line goes to. In the drawing's own coordinates. */
export function reached(found: Scene): [number, number][] {
  const lines = new Set(found.lanes.map((lane) => lane.to));
  return [
    ...found.skaters
      .filter((one) => one.moved || lines.has(one.id))
      .map((one): [number, number] => [one.x, one.y]),
    ...found.lanes.flatMap((lane): [number, number][] => [lane.from, lane.end]),
    ...found.ghosts.map((one): [number, number] => [one.x, one.y]),
  ];
}

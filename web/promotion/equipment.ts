import type { Selection } from "./links";
import jersey from "./media/jersey.webp?inline";
import puck from "./media/puck.webp?inline";
import skate from "./media/skate.webp?inline";

const pictures = { player: skate, gameday: jersey, sharpen: puck };
export function equipment(
  app: Selection,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return `<image x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet" href="${pictures[app]}"/>`;
}

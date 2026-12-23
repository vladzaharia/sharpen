// The faceoff a guide explains, as a drawn rink: our center draws it back, a
// defenseman sends it up the boards, and the winger skates on to it.

import { cloths, sweater } from "../site/home/sprite.tsx";
import { sheet } from "../site/plus/drawings.ts";

/** A sweater on its spot, `x` and `y` in feet on the sheet. */
function man(kit: "dark" | "light", number: string, x: number, y: number) {
  return `<g transform="translate(${x} ${y}) skewX(9)"><svg x="-4.5" y="-4.5" width="9" height="9" viewBox="0 0 200 200">${sweater(`ice-owls-${kit}`, number)}</svg></g>`;
}

const LABEL =
  "Faceoff in our end. Number 19 draws the puck back to number 4, who sends it up the boards to number 12 skating up the wing.";

export function faceoff() {
  const ours = [
    ["30", 14, 42.5],
    ["27", 20, 55],
    ["4", 19, 73],
    ["9", 30, 51.5],
    ["19", 25.5, 64.5],
    ["12", 36, 77],
  ] as const;
  const theirs = [
    ["7", 37, 64.5],
    ["22", 42, 53],
  ] as const;
  return `<div class="rink-play"><svg viewBox="-1 35 80 52" role="img" aria-label="${LABEL}"><defs>${cloths()}</defs><g transform="translate(6.7 0) skewX(-9)">${sheet}<path class="ice__pass" d="M31 64.5L20 73C27 83 46 82 63 79"/><path class="ice__done" d="M37 77C46 76 52 79 61 79"/><path class="ice__head" d="M64 79L60.5 76.8V81.2Z"/>${theirs.map(([n, x, y]) => man("light", n, x, y)).join("")}${ours.map(([n, x, y]) => man("dark", n, x, y)).join("")}<circle class="ice__puck" cx="31" cy="64.5" r="1.25"/></g></svg></div>`;
}

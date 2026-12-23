import { f1 } from "../draw";

/** The net in its own box, 140 by 104. */
export const NET_WIDTH = 140 / 104;
/** Each cord ends on the bar behind the ice, which rises toward the middle. */
const MESH = `${(
  [
    [28, 86],
    [49, 81.2],
    [70, 80],
    [91, 81.2],
    [112, 86],
  ] satisfies [number, number][]
)
  .map(
    ([x, end]) =>
      `M${x} 10Q${f1(70 + (x - 70) * 0.94)} 50 ${f1(70 + (x - 70) * 0.9)} ${end}`,
  )
  .join(
    "",
  )}${[26, 44, 62].map((y) => `M10 ${y}Q70 ${y + 7} 130 ${y}`).join("")}`;

/** A net with nobody in it, `high` from its bar to the ice: a frame, its mesh and the bar on the ice behind it.
 * `more` widens the lines, for the dark rim that holds a net cut out of the paper on a light ground. */
export const net = (
  x: number,
  y: number,
  high: number,
  color: string,
  more = 0,
) => {
  const scale = high / 104;
  const wide = (v: number) => f1(v + (more * 2) / scale);
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${scale.toFixed(4)})" fill="none" stroke="${color}" stroke-linecap="round"><path stroke-width="${wide(10)}" d="M8 101V24Q8 8 24 8H116Q132 8 132 24V101"/><path stroke-width="${wide(6)}" d="M12 99Q30 80 70 80T128 99"/><path stroke-width="${wide(3)}" d="${MESH}"/></g>`;
};

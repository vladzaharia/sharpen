// Block letters for sweaters, our own: strokes on a small grid with cut corners,
// so there is no font to load and none to license. A grid is 4 wide and 6 high.
type Line = readonly (readonly [number, number])[];
const O: Line = [[0, 1], [1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1]];
const SHAPES: Record<string, readonly Line[]> = {
  "0": [O],
  "1": [[[0.9, 1.1], [2, 0], [2, 6]], [[0.8, 6], [3.2, 6]]],
  "2": [[[0, 1.4], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2.2], [0, 6], [4, 6]]],
  "3": [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3], [1.5, 3]], [[3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  "4": [[[3, 6], [3, 0], [0, 4.2], [4, 4.2]]],
  "5": [[[4, 0], [0, 0], [0, 2.6], [3, 2.6], [4, 3.6], [4, 5], [3, 6], [1, 6], [0, 5]]],
  "6": [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 3.7], [3, 2.7], [0, 2.7]]],
  "7": [[[0, 0], [4, 0], [4, 0.8], [1.6, 6]]],
  "8": [[[1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3], [1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3]]],
  "9": [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 1], [3, 0], [1, 0], [0, 1], [0, 2.3], [1, 3.3], [4, 3.3]]],
  A: [[[0, 6], [0, 1.4], [1.4, 0], [2.6, 0], [4, 1.4], [4, 6]], [[0, 3.7], [4, 3.7]]],
  B: [[[0, 0], [3, 0], [4, 0.9], [4, 2.1], [3.1, 3], [0, 3]], [[3.1, 3], [4, 3.9], [4, 5.1], [3, 6], [0, 6], [0, 0]]],
  C: [[[4, 1.2], [4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4.8]]],
  D: [[[0, 0], [2.8, 0], [4, 1.2], [4, 4.8], [2.8, 6], [0, 6], [0, 0]]],
  E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3.2, 3]]],
  F: [[[4, 0], [0, 0], [0, 6]], [[0, 3], [3.2, 3]]],
  G: [[[4, 1.2], [4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 3.3], [2.3, 3.3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[2, 0], [2, 6]]],
  J: [[[4, 0], [4, 5], [3, 6], [1, 6], [0, 5], [0, 4.4]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0.4, 3.4]], [[1.6, 2.4], [4, 6]]],
  L: [[[0, 0], [0, 6], [3.8, 6]]],
  M: [[[0, 6], [0, 0], [2, 3], [4, 0], [4, 6]]],
  N: [[[0, 6], [0, 0], [4, 6], [4, 0]]],
  O: [O],
  P: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2.4], [3, 3.4], [0, 3.4]]],
  Q: [O, [[2.4, 4.2], [4.2, 6.4]]],
  R: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2.3], [3, 3.3], [0, 3.3]], [[2, 3.3], [4, 6]]],
  S: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 2], [1, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  U: [[[0, 0], [0, 5], [1, 6], [3, 6], [4, 5], [4, 0]]],
  V: [[[0, 0], [2, 6], [4, 0]]],
  W: [[[0, 0], [0.9, 6], [2, 2.4], [3.1, 6], [4, 0]]],
  X: [[[0, 0], [4, 6]], [[4, 0], [0, 6]]],
  Y: [[[0, 0], [2, 3], [4, 0]], [[2, 3], [2, 6]]],
  Z: [[[0, 0], [4, 0], [0, 6], [4, 6]]],
  "-": [[[0.8, 3.1], [3.2, 3.1]]],
  "'": [[[2, 0], [2, 1.3]]],
  ".": [[[2, 5.7], [2, 6]]],
};
const THIN = new Set(["I", "'", ".", "1"]);

export type Lettering = {
  /** Height of a letter. */
  high: number;
  /** Width of a letter against its height. */
  wide?: number;
  /** Thickness of a stroke against its height. */
  bold?: number;
  color: string;
  edge?: string;
  /** A second line around the first. */
  rim?: string;
  /** No wider than this: letters get narrower, never lower. */
  room?: number;
  /** Raises the middle, for a name over a number. */
  arch?: number;
};

/** The marks one can print; what is none of them loses its accent or goes. */
export const printable = (text: string) =>
  text
    .normalize("NFD")
    .toUpperCase()
    .replace(/[^0-9A-Z.' -]/g, "");

/** Prints `text` with its middle at x and its top at y. */
export function letter(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  style: Lettering,
) {
  const { high, wide = 0.6, bold = 0.19, color, edge, rim, room, arch = 0 } = style;
  const line = high * bold;
  const w = high * wide - line;
  const gap = high * 0.12 + line;
  const signs = [...printable(text)];
  const each = signs.map((s) => (s === " " ? w * 0.45 : THIN.has(s) ? w * (s === "1" ? 0.62 : 0.05) : w));
  const all = each.reduce((a, b) => a + b, 0) + gap * Math.max(0, signs.length - 1) + line;
  const squeeze = room && all > room ? room / all : 1;
  const paths: Path2D[] = [];
  let at = -all / 2 + line / 2;
  for (const [i, sign] of signs.entries()) {
    const width = each[i] as number;
    const path = new Path2D();
    const middle = (at + width / 2) / (all / 2 || 1);
    const drop = arch * high * middle * middle;
    for (const stroke of SHAPES[sign] ?? [])
      for (const [k, [px, py]] of stroke.entries()) {
        const u = THIN.has(sign) ? width / 2 + (px - 2) * (w / 4) : (px / 4) * width;
        const to = [
          x + (at + u) * squeeze,
          y + line / 2 + drop + (py / 6) * (high - line),
        ] as const;
        if (k === 0) path.moveTo(...to);
        else path.lineTo(...to);
      }
    paths.push(path);
    at += width + gap;
  }
  ctx.save();
  ctx.lineJoin = "miter";
  ctx.miterLimit = 3;
  ctx.lineCap = "square";
  for (const [paint, more] of [[rim, 0.16], [edge, 0.075], [color, 0]] as const) {
    if (!paint) continue;
    ctx.strokeStyle = paint;
    ctx.lineWidth = line * Math.min(1, squeeze * 1.15) + high * more;
    for (const path of paths) ctx.stroke(path);
  }
  ctx.restore();
}

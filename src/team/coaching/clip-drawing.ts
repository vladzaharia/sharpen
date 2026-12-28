/** A drawing for one moment of a clip: numbers only, in feet of the ice. The server and the page read it with this. */
import { InputError } from "../../errors";

export const DRAWING_SHAPES = 12;
/** A sheet in feet, and how far off it a shape may reach. */
const LENGTH = 200;
const WIDTH = 85;
const OFF = 5;
/** The widest circle: from the middle of the sheet to the boards and past them. */
const RADIUS = WIDTH / 2 + OFF;

export type Point = [x: number, y: number];
export type Shape =
  | { kind: "arrow" | "line"; from: Point; to: Point }
  | { kind: "circle"; at: Point; r: number };
export type Drawing = {
  /** The second of the film it belongs to. */
  at: number;
  on: "ice";
  shapes: Shape[];
};

const refuse = () => new InputError("That drawing can’t be sent.");

/** An object with these fields and no other. */
function fields(value: unknown, ...names: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== names.length ||
    !names.every((name) => Object.hasOwn(value, name))
  )
    throw refuse();
  return value as Record<string, unknown>;
}

/** A finite number, rounded to a tenth, from `low` to `high`. */
function tenth(value: unknown, low: number, high: number) {
  if (typeof value !== "number") throw refuse();
  // Adding 0 turns -0 into 0.
  const n = Math.round(value * 10) / 10 + 0;
  if (!(n >= low && n <= high)) throw refuse();
  return n;
}

function point(value: unknown): Point {
  if (!Array.isArray(value) || value.length !== 2) throw refuse();
  return [
    tenth(value[0], -OFF, LENGTH + OFF),
    tenth(value[1], -OFF, WIDTH + OFF),
  ];
}

function shape(value: unknown): Shape {
  const kind = (value as { kind?: unknown } | null)?.kind;
  if (kind === "circle") {
    const s = fields(value, "kind", "at", "r");
    return { kind, at: point(s.at), r: tenth(s.r, 0.1, RADIUS) };
  }
  if (kind !== "arrow" && kind !== "line") throw refuse();
  const s = fields(value, "kind", "from", "to");
  return { kind, from: point(s.from), to: point(s.to) };
}

/** The drawing as it is kept, or a refusal of the whole of it. `clip` is where the clip starts and ends on the film. */
export function readDrawing(
  value: unknown,
  clip: { start: number; end: number },
): Drawing {
  const d = fields(value, "at", "on", "shapes");
  const { on, shapes } = d;
  if (
    on !== "ice" ||
    !Array.isArray(shapes) ||
    !shapes.length ||
    shapes.length > DRAWING_SHAPES
  )
    throw refuse();
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    at: tenth(d.at, round(clip.start), round(clip.end)),
    on,
    // `from` visits holes too, which `map` would leave as they are.
    shapes: Array.from(shapes, shape),
  };
}

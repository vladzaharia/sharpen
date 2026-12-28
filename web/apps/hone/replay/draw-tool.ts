// What a Captain has drawn so far, and every way back from it. No page in here.
import {
  DRAWING_SHAPES,
  type Point,
  type Shape,
} from "../../../../src/team/coaching/clip-drawing";
import { type Kind, made, type Sheet } from "./drawing";

export type Tool = {
  kind: Kind;
  shapes: Shape[];
  /** What was there before each change, the newest last: a Clear too. */
  past: Shape[][];
  /** The first of two places. */
  first?: Point;
  /** What the last step did, for those who do not see it. */
  said: string;
};

export const kindName: Record<Kind, string> = {
  arrow: "Arrow",
  circle: "Circle",
  line: "Line",
};

export const kinds: Kind[] = ["arrow", "circle", "line"];

export const begin = (shapes: Shape[] = []): Tool => ({
  kind: "arrow",
  shapes,
  past: [],
  said: "",
});

export const full = ({ shapes }: Tool) => shapes.length >= DRAWING_SHAPES;

export const choose = (tool: Tool, kind: Kind): Tool => ({
  ...tool,
  kind,
  first: undefined,
});

export const set = (tool: Tool, first: Point): Tool =>
  full(tool) ? tool : { ...tool, first, said: "Start set" };

export const drop = (tool: Tool): Tool => ({ ...tool, first: undefined });

const change = (tool: Tool, shapes: Shape[], said: string): Tool => ({
  ...tool,
  shapes,
  past: [...tool.past, tool.shapes],
  first: undefined,
  said,
});

/** The shapes, and the one under the hand that is now at `end`. */
export function underHand(
  { first, kind, shapes }: Tool,
  end: Point | undefined,
  rink: Sheet,
): Shape[] {
  const next = first && end && made(kind, first, end, rink);
  return next ? [...shapes, next] : shapes;
}

/** From one place to the other. Too short to have been meant changes nothing. */
export function draw(tool: Tool, a: Point, b: Point, rink: Sheet): Tool {
  const shape = full(tool) ? null : made(tool.kind, a, b, rink);
  if (!shape) return tool;
  const next = [...tool.shapes, shape];
  const name = kindName[tool.kind];
  return change(
    tool,
    next,
    next.length === DRAWING_SHAPES
      ? `${name}, ${next.length} of ${DRAWING_SHAPES}`
      : `${name} drawn`,
  );
}

export const canUndo = ({ first, past, shapes }: Tool) =>
  !!first || !!past.length || !!shapes.length;

/** First the place that was set, then one step after the other. A drawing taken
 * up again has no steps: its newest shape goes. */
export function undo(tool: Tool): Tool {
  if (tool.first) return { ...tool, first: undefined, said: "Undone" };
  const before = tool.past.at(-1) ?? tool.shapes.slice(0, -1);
  if (!canUndo(tool)) return tool;
  return {
    ...tool,
    shapes: before,
    past: tool.past.slice(0, -1),
    said: "Undone",
  };
}

export const clear = (tool: Tool): Tool =>
  tool.shapes.length ? change(tool, [], "Cleared") : drop(tool);

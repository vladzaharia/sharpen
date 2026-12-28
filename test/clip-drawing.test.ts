import { describe, expect, it } from "vitest";
import {
  DRAWING_SHAPES,
  type Drawing,
  readDrawing,
} from "../src/team/coaching/clip-drawing";

const clip = { start: 10, end: 18 };
const arrow = { kind: "arrow", from: [20, 30], to: [40, 50] };
const circle = { kind: "circle", at: [100, 42.5], r: 8 };
const whole = { at: 14, on: "ice", shapes: [arrow] };
const read = (value: unknown) => readDrawing(value, clip);
const one = (shape: unknown) => ({ ...whole, shapes: [shape] });

describe("a drawing for a clip", () => {
  it("reads the largest right one, rounded to a tenth, and reads it back the same", () => {
    const far = {
      kind: "line",
      from: [-5.04, -5],
      to: [205.04, 89.96],
    };
    const drawing = read({
      at: 17.96,
      on: "ice",
      shapes: Array.from({ length: DRAWING_SHAPES }, (_, i) =>
        i ? far : { kind: "circle", at: [-0.01, 42.54], r: 47.5 },
      ),
    });
    expect(drawing.at).toBe(18);
    expect(drawing.shapes).toHaveLength(DRAWING_SHAPES);
    expect(drawing.shapes[0]).toEqual({
      kind: "circle",
      at: [0, 42.5],
      r: 47.5,
    });
    expect(drawing.shapes[1]).toEqual({
      kind: "line",
      from: [-5, -5],
      to: [205, 90],
    });
    const stored = JSON.stringify(drawing);
    expect(stored.length).toBeLessThanOrEqual(2048);
    expect(read(JSON.parse(stored) as Drawing)).toEqual(drawing);
  });

  it.each(
    Object.entries({
      "no object": "line",
      nothing: null,
      "a list": [whole],
      "an unknown field": { ...whole, color: "red" },
      "a missing field": { at: 14, shapes: [arrow] },
      "a word for the ice": { ...whole, on: "film" },
      "no shapes": { ...whole, shapes: [] },
      "a 13th shape": { ...whole, shapes: Array(13).fill(arrow) },
      "shapes that are no list": { ...whole, shapes: arrow },
      "a hole in the list": { ...whole, shapes: Array(2) },
      "a second before the clip": { ...whole, at: 9.9 },
      "a second after the clip": { ...whole, at: 18.1 },
      "a second as text": { ...whole, at: "14" },
      "no second": { ...whole, at: Number.NaN },
      "an unknown kind": one({ ...arrow, kind: "text" }),
      "a shape that is nothing": one(null),
      "a shape with a word": one({ ...arrow, label: "go" }),
      "an arrow with a radius": one({ ...arrow, r: 3 }),
      "a circle with ends": one({ kind: "circle", from: [1, 1], to: [2, 2] }),
      "a point of three": one({ ...arrow, to: [1, 2, 3] }),
      "a point as an object": one({ ...arrow, to: { x: 1, y: 2 } }),
      "a number as text": one({ ...arrow, to: ["1", 2] }),
      NaN: one({ ...arrow, to: [Number.NaN, 2] }),
      infinity: one({ ...arrow, to: [1, Number.POSITIVE_INFINITY] }),
      "past the far end": one({ ...arrow, to: [205.1, 2] }),
      "past the near end": one({ ...arrow, to: [-5.1, 2] }),
      "past the far side": one({ ...arrow, to: [1, 90.1] }),
      "past the near side": one({ ...arrow, from: [1, -5.1] }),
      "no radius": one({ ...circle, r: 0 }),
      "a radius under nothing": one({ ...circle, r: -3 }),
      "a circle too wide": one({ ...circle, r: 47.6 }),
      "a centre off the ice": one({ ...circle, at: [300, 2] }),
      "a field named for the prototype": JSON.parse(
        '{"at":14,"on":"ice","shapes":[],"__proto__":{}}',
      ),
    }),
  )("refuses %s", (_, value) => {
    expect(() => read(value)).toThrow("That drawing can’t be sent.");
  });
});

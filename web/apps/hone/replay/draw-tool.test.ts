import { expect, it } from "vitest";
import {
  begin,
  canUndo,
  choose,
  clear,
  draw,
  drop,
  full,
  set,
  underHand,
  undo,
} from "./draw-tool";
import { ahead, drawnBy, drawnIn, ranOver } from "./drawings";

const rink = { length: 200, width: 85 };
const three = () => {
  let tool = draw(begin(), [20, 20], [60, 40], rink);
  tool = draw(choose(tool, "circle"), [100, 40], [110, 40], rink);
  return draw(choose(tool, "line"), [150, 10], [170, 70], rink);
};

it("draws with the tool that was chosen and says what it drew", () => {
  const tool = three();
  expect(tool.shapes.map(({ kind }) => kind)).toEqual([
    "arrow",
    "circle",
    "line",
  ]);
  expect(tool.said).toBe("Line drawn");
});

it("goes back one step at a time, over a Clear too", () => {
  const tool = clear(three());
  expect(tool.shapes).toEqual([]);
  expect(undo(tool).shapes).toHaveLength(3);
  expect(undo(undo(tool)).shapes).toHaveLength(2);
  let none = tool;
  for (let i = 0; i < 9; i++) none = undo(none);
  expect(none.shapes).toEqual([]);
  expect(canUndo(none)).toBe(false);
});

it("drops a set place before it takes a shape back", () => {
  const tool = set(three(), [40, 40]);
  expect(undo(tool)).toMatchObject({ first: undefined });
  expect(undo(tool).shapes).toHaveLength(3);
  expect(drop(tool).first).toBeUndefined();
  expect(choose(tool, "arrow").first).toBeUndefined();
});

it("keeps the set place when the second is too near", () => {
  const tool = set(begin(), [40, 40]);
  expect(draw(tool, [40, 40], [41, 40], rink)).toBe(tool);
});

it("shows the shape under the hand before it is let go", () => {
  const tool = set(three(), [40, 40]);
  expect(underHand(tool, undefined, rink)).toBe(tool.shapes);
  expect(underHand(tool, [41, 40], rink)).toBe(tool.shapes);
  const [shape] = underHand(tool, [90, 40], rink).slice(3);
  expect(shape).toMatchObject({ kind: "line" });
  expect(tool.shapes).toHaveLength(3);
});

it("takes twelve shapes and no more", () => {
  let tool = begin();
  for (let i = 0; i < 14; i++)
    tool = draw(tool, [10 + i, 10], [10 + i, 40], rink);
  expect(tool.shapes).toHaveLength(12);
  expect(tool.said).toBe("Arrow, 12 of 12");
  expect(full(tool)).toBe(true);
  expect(set(tool, [1, 1]).first).toBeUndefined();
  expect(full(undo(tool))).toBe(false);
});

it("takes the newest shape from a drawing that was taken up again", () => {
  const tool = begin(three().shapes);
  expect(undo(tool).shapes).toHaveLength(2);
});

it("stops where the film ran over the moment, not where it jumped over it", () => {
  expect(ranOver(10, 9.9, 10.02)).toBe(true);
  expect(ranOver(10, 9.9, 9.95)).toBe(false);
  expect(ranOver(10, 10, 10.1)).toBe(false);
  expect(ranOver(10, 4, 14)).toBe(false);
});

it("stops at a moment the clip starts with, once until it goes back", () => {
  expect(ranOver(10, 10, 10, 10)).toBe(true);
  expect(ranOver(10, 9.9, 10.05, 9.9)).toBe(true);
  expect(ranOver(10, 10, 10.1, 6)).toBe(false);
  expect(ahead(10, 10, 10.1)).toBe(false);
  expect(ahead(10, 18, 10)).toBe(true);
  expect(ahead(10, 18, 12)).toBe(false);
  expect(ahead(10, undefined, 6)).toBe(true);
});

it("brings the shapes in one after another", () => {
  const drawn = drawnBy(400);
  expect(drawn(0)).toBeGreaterThan(drawn(1));
  expect(drawn(2)).toBe(0);
  expect(drawnBy(drawnIn(3))(2)).toBe(1);
});

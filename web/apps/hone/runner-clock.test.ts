import { expect, test } from "vitest";
import {
  catchUp,
  hold,
  leftOf,
  more,
  REST,
  resume,
  skate,
  turn,
} from "./runner-clock";

const minute = 60_000;

test("a held clock keeps its time, and goes on with it", () => {
  const run = skate(0, 5, 1000);
  expect(leftOf(run, 1000 + minute)).toBe(4 * minute);
  const held = hold(run, 1000 + minute);
  expect(leftOf(held, 1000 + 9 * minute)).toBe(4 * minute);
  const on = resume(held, 20 * minute);
  expect(leftOf(on, 21 * minute)).toBe(3 * minute);
  expect(resume(on, 22 * minute)).toBe(on);
});

test("a drill leads to water, water to the next drill, and the last one waits", () => {
  const minutes = [5, 6];
  const first = skate(0, 5, 0);
  expect(turn(first, minutes, 4 * minute)).toBe(first);
  const water = turn(first, minutes, 5 * minute);
  expect(water).toMatchObject({ step: 1, rest: true, total: REST });
  const last = turn(water, minutes, 5 * minute + REST);
  expect(last).toMatchObject({ step: 1, rest: false, total: 6 * minute });
  const over = turn(last, minutes, 60 * minute);
  expect(over).toMatchObject({ step: 1, rest: false, left: 0, end: undefined });
  expect(turn(over, minutes, 61 * minute)).toBe(over);
});

test("a minute more runs on, stays held, and wakes a clock on zero", () => {
  const run = skate(0, 5, 0);
  expect(leftOf(more(run, minute), minute)).toBe(5 * minute);
  const held = more(hold(run, minute), minute);
  expect(held.end).toBeUndefined();
  expect(held).toMatchObject({ left: 5 * minute, total: 6 * minute });
  const over = turn(run, [5], 5 * minute);
  expect(leftOf(more(over, 5 * minute), 5 * minute)).toBe(minute);
  expect(more(over, 5 * minute).end).toBe(6 * minute);
});

test("a clock nobody watched stands where it would have", () => {
  const minutes = [5, 6];
  const run = skate(0, 5, 0);
  expect(catchUp(run, minutes, 4 * minute).run).toBe(run);
  // Five on the ice, one of water, two into the second drill.
  const second = catchUp(run, minutes, 8 * minute);
  expect(second.run).toMatchObject({ step: 1, rest: false });
  expect(leftOf(second.run, 8 * minute)).toBe(4 * minute);
  expect(second.stood).toBeUndefined();
  const over = catchUp(run, minutes, 90 * minute);
  expect(over.run).toMatchObject({ step: 1, left: 0, end: undefined });
  expect(over.stood).toBe(12 * minute);
  const held = hold(run, minute);
  expect(catchUp(held, minutes, 90 * minute).run).toBe(held);
});

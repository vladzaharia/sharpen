import { expect, test } from "vitest";
import {
  hold,
  leftOf,
  more,
  REST,
  resume,
  settle,
  skate,
  skated,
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

test("a clock set forward or back never gives more than the drill", () => {
  const run = skate(0, 5, 10 * minute);
  expect(leftOf(run, 0)).toBe(5 * minute);
  expect(settle(run, [5, 6], 0)).toMatchObject({ step: 0, end: 5 * minute });
  expect(settle(run, [5, 6], 60 * minute)).toMatchObject({
    step: 0,
    rest: false,
    missed: true,
  });
});

test("a turn seen a moment late is taken", () => {
  const run = skate(0, 5, 0);
  expect(settle(run, [5, 6], 4 * minute)).toBe(run);
  expect(settle(run, [5, 6], 5 * minute + 2000)).toMatchObject({
    step: 1,
    rest: true,
    end: 5 * minute + REST,
  });
});

test("a clock nobody watched stands at the drill where it was left", () => {
  const minutes = [5, 6];
  const run = skate(0, 5, 0);
  const slept = settle(run, minutes, 90 * minute);
  expect(slept).toMatchObject({ step: 0, left: 0, missed: true });
  expect(slept.end).toBeUndefined();
  expect(more(slept, 90 * minute).missed).toBe(false);
  const water = turn(run, minutes, 5 * minute);
  const due = settle(water, minutes, 90 * minute);
  expect(due).toMatchObject({ step: 1, rest: false, left: 6 * minute });
  expect(due.end).toBeUndefined();
  expect(slept.stood).toBe(5 * minute);
  const held = hold(run, minute);
  expect(held.stood).toBe(minute);
  expect(settle(held, minutes, 90 * minute)).toBe(held);
});

test("a pause logged an hour later ends where it paused", () => {
  const paused = hold(skate(0, 20, 0), 9 * minute);
  // Holding it again, as End session? does, moves nothing.
  expect(hold(paused, 69 * minute).stood).toBe(9 * minute);
});

test("going on forgets where End session? held it", () => {
  const on = resume(hold(skate(0, 20, 0), 5 * minute), 6 * minute);
  expect(on.stood).toBeUndefined();
  expect(hold(on, 10 * minute).stood).toBe(10 * minute);
});

test("a drill counts once half its time ran, or when one goes on from its end", () => {
  const run = skate(1, 8, 0);
  expect(skated(run, leftOf(run, minute))).toEqual([]);
  expect(skated(run, leftOf(run, 4 * minute))).toEqual([1]);
  const missed = settle(run, [5, 8, 6], 60 * minute);
  expect(skated(missed, 0)).toEqual([]);
  expect(skated(missed, 0, true)).toEqual([1]);
  // What was skated stays through water and a drill passed over.
  const water = turn({ ...run, did: [0] }, [5, 8, 6], 8 * minute);
  expect(water.did).toEqual([0, 1]);
  const next = turn(water, [5, 8, 6], 8 * minute + REST);
  expect(next).toMatchObject({ step: 2, rest: false, did: [0, 1] });
  expect(skated(next, 5 * minute)).toEqual([0, 1]);
  expect(skated({ ...next, step: 0, did: [1] }, 0)).toEqual([0, 1]);
});

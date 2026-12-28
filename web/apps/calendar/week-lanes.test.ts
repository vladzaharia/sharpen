import { expect, it } from "vitest";
import { weekLanes } from "./week-lanes";

it("sets two things of one evening in one block, and one alone by itself", () => {
  expect(
    weekLanes([
      { from: 19.75, to: 21 },
      { from: 9, to: 10 },
      { from: 19.1, to: 19.4 },
    ]),
  ).toEqual([
    { lane: 1, of: 2, start: 19.1 },
    { lane: 0, of: 1, start: 9 },
    { lane: 0, of: 2, start: 19.1 },
  ]);
});

it("uses a lane again once it is free, and has no more than three", () => {
  expect(
    weekLanes([
      { from: 18, to: 20 },
      { from: 18.5, to: 23 },
      { from: 20, to: 22 },
    ]).map(({ lane, of }) => [lane, of]),
  ).toEqual([
    [0, 2],
    [1, 2],
    [0, 2],
  ]);
  const crowd = weekLanes(
    Array.from({ length: 5 }, () => ({ from: 8, to: 9 })),
  );
  expect(Math.max(...crowd.map(({ of }) => of))).toBe(3);
});

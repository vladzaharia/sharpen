import { expect, it } from "vitest";
import type { ClipTimes } from "../../../../src/team/coaching/control";
import { controlOf } from "./control";

const clock = {
  elapsed: 130000,
  home: 66000,
  away: 44000,
  loose: 0,
  contested: 0,
  unknown: 0,
};
const times = [
  {
    id: "g-1",
    home: "Ice Owls",
    away: "Northshore",
    side: "home",
    practice: false,
    clock,
    players: [{ id: "p1", clock, control: 8000 }],
  },
] as unknown as ClipTimes[];

it("says how long one player was on the puck", () => {
  expect(controlOf(times, "g-1", "p1")).toEqual([
    { label: "Visible", value: "2:10" },
    { label: "On puck", value: "8 s" },
    { label: "Team share", value: "60%" },
  ]);
});

it("says both teams where nobody is asked for, and nothing it does not know", () => {
  expect(controlOf(times, "g-1").map(({ label }) => label)).toEqual([
    "Team",
    "Opponent",
    "Team share",
  ]);
  expect(controlOf(times, "g-1", "p9")).toEqual([]);
  expect(controlOf(times, "g-2")).toEqual([]);
  expect(controlOf(undefined, "g-1")).toEqual([]);
});

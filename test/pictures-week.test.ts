import { expect, it } from "vitest";
import { week } from "../src/pictures/faces/week";
import type { WeekPicture } from "../src/pictures/spec";

const us = { name: "Ice Owls", short: "IO", primary: "#14532d" };
const size = (svg: string) =>
  /viewBox="0 0 (\d+) (\d+)"/.exec(svg)?.slice(1).map(Number) as [
    number,
    number,
  ];
const strip = (ice: WeekPicture["days"][number]["ice"]) =>
  week(
    {
      us,
      kind: "drop-in",
      days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) => ({
        day,
        date: String(14 + i),
        ice: i === 2 ? ice : "none",
      })),
    },
    "Drop-in",
  );

it("draws a week no higher than a quarter of its width", () => {
  const [wide, high] = size(strip("open"));
  expect(high * 4).toBeLessThanOrEqual(wide);
});

it("tells the days apart by their ice", () => {
  const all = (["none", "open", "club", "hole", "full", "over"] as const).map(
    (ice) => strip(ice),
  );
  expect(new Set(all).size).toBe(all.length);
});

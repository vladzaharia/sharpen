import { expect, it } from "vitest";
import coaching from "../src/team/coaching/topics.json";
import { motion, variants } from "../src/training/motion";
import { activity, drills, groupFit } from "../src/training/practice";

const every = drills.flatMap((drill, i) =>
  [1, 2, 3].flatMap((n) =>
    [false, true]
      .filter((net) => groupFit(drill, i, n, net))
      .map((net) => activity(i, n, net)),
  ),
);

it("gives every distance in feet or sticks", () => {
  const said = JSON.stringify([drills, motion, variants, coaching, every]);
  expect(said.match(/.{20}\d ?(?:m|cm|met(?:er|re)s?)\b.{10}/g)).toBeNull();
});

it("draws a gate as wide as the words set it", () => {
  let gates = 0;
  for (const { idKey, setup, pair } of every)
    for (const [, feet] of setup.matchAll(/(\d+)-foot (?:\w+ )?gate/g)) {
      const cones = pair.show.cones ?? [];
      const widths = cones.flatMap(([a, b], at) =>
        cones.slice(at + 1).map(([c, d]) => Math.hypot(a - c, b - d)),
      );
      gates++;
      expect(
        Math.min(...widths.map((wide) => Math.abs(wide - Number(feet)))),
        `${idKey}: ${feet} feet, drawn ${widths.map((w) => w.toFixed(1))}`,
      ).toBeLessThanOrEqual(1);
    }
  expect(gates).toBeGreaterThan(10);
});

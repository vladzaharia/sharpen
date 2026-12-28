import { expect, test } from "vitest";
import { rivers } from "../../../../src/team/coaching/rivers";
import { type Place, stepList } from "../../../../src/team/coaching/steps";
import { course, drawn, small } from "./course";

const places: Place[] = ["forward", "defense", "goalie"];
const streams = places.flatMap((place) =>
  rivers(place, {}).map((stream) => ({ place, stream })),
);

test("every step has a row of its own, under what it builds on", () => {
  for (const { stream } of streams) {
    const { rows, lanes, joined } = course(stream);
    expect(rows.map((row) => row.step.id).sort()).toEqual(
      stream.steps.map((row) => row.step.id).sort(),
    );
    const at = new Map(rows.map((row, i) => [row.step.id, i]));
    rows.forEach((row, i) => {
      expect(row.lane).toBeLessThan(lanes);
      for (const id of row.step.after ?? [])
        if (at.has(id)) expect(at.get(id)).toBeLessThan(i);
        else expect(row.from).toContain(id);
      // Every step before it here has its line, up or joining.
      expect(
        [row.up, ...row.joins]
          .flatMap((n) => (n === undefined ? [] : [rows[n]?.step.id]))
          .sort(),
      ).toEqual((row.step.after ?? []).filter((id) => at.has(id)).sort());
      // A line that joins runs outside, where no step stands.
      if (joined) expect(row.lane).toBeLessThan(lanes - 1);
    });
  }
});

test("no line runs through a step that is not on it", () => {
  for (const { stream } of streams) {
    const { rows } = course(stream);
    rows.forEach((row, i) => {
      // A line runs straight down in the lane of the step it leaves.
      const up = row.up === undefined ? undefined : rows[row.up];
      if (row.up === undefined || !up) return;
      for (const between of rows.slice(row.up + 1, i))
        if (between.lane === up.lane) expect(between.up).toBe(row.up);
    });
  }
});

test("a line is drawn for every step before a step, and one leads in", () => {
  for (const { stream } of streams) {
    const plan = course(stream);
    const spots = plan.rows.map((row, i) => ({
      y: i * 60,
      tall: 56,
      ...(row.from.length && { inlet: i * 60 - 40 }),
    }));
    const { ways, points } = drawn(plan, spots, plan.rows.length * 60, false);
    const own = new Set(plan.rows.map((row) => row.step.id));
    for (const { step } of plan.rows) {
      const given = (step.after ?? []).map((id) => `${id}>${step.id}`);
      const inside = (step.after ?? []).some((id) => own.has(id));
      expect(
        ways.map((way) => way.key).filter((key) => key.endsWith(`>${step.id}`)),
      ).toHaveLength(given.length + (inside ? 0 : 1));
    }
    // Room for the names stays at the width of a phone.
    expect(Math.max(...points.map((p) => p.x))).toBeLessThan(170);
    expect(small(plan).width).toBeLessThan(280);
  }
  expect(stepList.streams.length).toBeGreaterThan(0);
});

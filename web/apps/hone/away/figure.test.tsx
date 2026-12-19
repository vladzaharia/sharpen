import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { exerciseIds } from "../../../../src/training/away/catalog";
import { Figure } from "./figure";
import { pose } from "./floor";
import { diff, length } from "./rig";

describe("Off-ice movement demonstrations", () => {
  it("shows every exercise from both angles without moving controls or changing the frame", () => {
    for (const id of exerciseIds) {
      const distinct = new Set<string>();
      const viewBoxes = new Set<string>();
      for (const other of [false, true]) {
        for (const time of [0, 50, 100]) {
          const html = renderToStaticMarkup(
            <Figure id={id} time={time} other={other} label={id} />,
          );
          expect(html, id).not.toMatch(/NaN|Infinity|(?:src|href)=/);
          expect(html).toContain('role="img"');
          viewBoxes.add(html.match(/viewBox="([^"]+)"/)?.[1] ?? "");
          distinct.add(html);
        }
      }
      expect(viewBoxes.size, id).toBe(1);
      expect(distinct.size, id).toBeGreaterThanOrEqual(4);
    }
  });
  it("keeps arm and leg lengths consistent through the movement", () => {
    for (const id of exerciseIds)
      for (let t = 0; t <= 100; t += 5) {
        const p = pose(id, t);
        for (const l of [p.left, p.right]) {
          const offsets = [
            length(diff(l.hip, l.knee)) - 43,
            length(diff(l.knee, l.ankle)) - 42,
            length(diff(l.shoulder, l.elbow)) - 30,
            length(diff(l.elbow, l.wrist)) - 26,
          ];
          expect(
            Math.max(...offsets.map(Math.abs)),
            `${id} ${t}%`,
          ).toBeLessThan(4);
        }
      }
  });
  it("keeps the band press centred between the shoulders", () => {
    for (const time of [0, 50, 100]) {
      const { left, right } = pose("band-press", time);
      expect(Math.abs(left.wrist[0] - right.wrist[0])).toBeLessThan(9);
      expect(left.wrist[0] + right.wrist[0]).toBeCloseTo(0);
    }
  });
  it("lands a bound on the outside foot and bends the knee to absorb the landing", () => {
    const start = pose("skater-bound", 0);
    const air = pose("skater-bound", 50);
    const end = pose("skater-bound", 100);
    expect(start.left.ankle[1]).toBeLessThan(start.right.ankle[1]);
    expect(end.right.ankle[1]).toBeLessThan(end.left.ankle[1]);
    expect(end.right.ankle[0]).toBeGreaterThan(end.pelvis[0]);
    expect(end.pelvis[1]).toBeLessThan(start.pelvis[1]);
    for (const leg of [air.left, air.right]) {
      expect(leg.ankle[1]).toBeGreaterThan(end.right.ankle[1]);
    }
  });
  it("steps down completely and puts carried weights down after planting both feet", () => {
    for (const id of ["step-up", "suitcase-march", "farmer-carry"] as const) {
      const p = pose(id, 100);
      expect(p.left.ankle[1]).toBeCloseTo(8);
      expect(p.right.ankle[1]).toBeCloseTo(8);
      expect(p.left.ankle[2]).toBeCloseTo(p.right.ankle[2]);
      if (id === "step-up") {
        expect(p.left.ankle[2]).toBeLessThan(-30);
      } else {
        expect(p.equipment.length).toBe(id === "farmer-carry" ? 2 : 1);
        for (const weight of p.equipment) {
          expect(weight.a[1]).toBeGreaterThan(7);
          expect(weight.a[1]).toBeLessThan(12);
        }
      }
    }
  });
  it("compresses the soft ball between both knees without moving the feet", () => {
    const start = pose("ball-squeeze", 0);
    const hold = pose("ball-squeeze", 50);
    expect(hold.left.ankle).toEqual(start.left.ankle);
    expect(hold.right.ankle).toEqual(start.right.ankle);
    expect(hold.right.knee[0]).toBeLessThan(start.right.knee[0]);
    expect(hold.left.knee[0]).toBeGreaterThan(start.left.knee[0]);
    expect(hold.equipment[0]?.size).toBeLessThan(start.equipment[0]?.size ?? 0);
    expect(hold.yaw).toBeLessThan(45);
  });
  it("extends opposite limbs for the dead bug and the bird dog", () => {
    const bug = pose("dead-bug", 50);
    expect(bug.left.wrist[2]).toBeLessThan(bug.left.shoulder[2] - 45);
    expect(bug.right.ankle[2]).toBeGreaterThan(75);
    expect(bug.left.ankle[1]).toBeGreaterThan(bug.right.ankle[1]);
    const dog = pose("bird-dog", 50);
    expect(dog.left.wrist[2]).toBeGreaterThan(90);
    expect(dog.right.ankle[2]).toBeLessThan(-75);
    expect(dog.left.knee[1]).toBeLessThan(8);
  });
});

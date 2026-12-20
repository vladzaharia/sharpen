import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { exerciseIds } from "../../../../src/training/away/catalog";
import { Figure } from "./figure";
import { pose } from "./floor";
import { diff, length, mix, shoe } from "./rig";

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

  it("alternates low steps and the opposite arm, then brakes with both feet down", () => {
    const a = pose("fast-feet", 6);
    const b = pose("fast-feet", 17);
    const end = pose("fast-feet", 100);
    for (const [lead, planted] of [
      [a.right, a.left],
      [b.left, b.right],
    ] as const) {
      expect(lead.ankle[1]).toBeGreaterThan(planted.ankle[1]);
      expect(planted.wrist[2]).toBeGreaterThan(lead.wrist[2]);
      expect(planted.ankle[1]).toBe(8);
    }
    expect(end).toEqual(pose("fast-feet", 90));
    expect(end.left.ankle[1]).toBe(end.right.ankle[1]);
    const walk = [0, 50, 100].map((t) => pose("heel-walk", t));
    for (const [i, p] of walk.entries()) {
      const [front, back] = i === 1 ? [p.right, p.left] : [p.left, p.right];
      const gap = shoe(front).heel[2] - shoe(back).toe[2];
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(6);
    }
  });

  it("swings both arms and lands the forward jump on two feet before holding", () => {
    const load = pose("broad-jump", 20);
    const air = pose("broad-jump", 50);
    const land = pose("broad-jump", 68);
    const stop = pose("broad-jump", 100);
    expect(stop).toEqual(pose("broad-jump", 88));
    expect(stop.pelvis[1]).toBeLessThan(land.pelvis[1]);
    for (const s of ["left", "right"] as const) {
      expect(load[s].wrist[2]).toBeLessThan(load[s].shoulder[2]);
      expect(air[s].wrist[2]).toBeGreaterThan(air[s].shoulder[2]);
      expect(air[s].ankle[1]).toBeGreaterThan(land[s].ankle[1]);
      expect(stop[s].ankle[2]).toBeGreaterThan(air[s].ankle[2]);
      expect(
        length(diff(shoe(stop[s]).soleFront, shoe(land[s]).soleFront)),
      ).toBeCloseTo(0);
    }
  });

  it("keeps heels planted for toe lifts and the anchor fixed through a band turn", () => {
    const start = pose("toe-raise", 0);
    const hold = pose("toe-raise", 50);
    for (const s of ["left", "right"] as const) {
      const flat = shoe(start[s]);
      const raised = shoe(hold[s]);
      expect(length(diff(flat.soleBack, raised.soleBack))).toBeLessThan(0.01);
      expect(raised.toe[1]).toBeGreaterThan(flat.toe[1] + 5);
    }
    const near = pose("band-chop", 0);
    const far = pose("band-chop", 50);
    const band = (p: typeof near) =>
      p.equipment.find((part) => part.kind === "band");
    expect(band(far)?.a).toEqual(band(near)?.a);
    expect(band(far)?.b).toEqual(far.left.hand);
    expect(band(far)?.b).toEqual(far.right.hand);
    expect(far.left.wrist[0]).toBeGreaterThan(near.left.wrist[0]);
    expect(far.left.ankle[1]).toBeGreaterThan(near.left.ankle[1]);
    expect(
      length(diff(shoe(near.left).soleFront, shoe(far.left).soleFront)),
    ).toBeLessThan(0.01);
    const squat = pose("band-squat", 50);
    expect(band(squat)?.a).toEqual(mix(squat.left.knee, squat.left.hip, 0.23));
    expect(band(squat)?.b).toEqual(
      mix(squat.right.knee, squat.right.hip, 0.23),
    );
  });

  it("keeps the planted leg aligned on the chair rise and the thigh down for extensions", () => {
    const seated = pose("chair-rise", 0);
    for (const t of [0, 15, 25, 50, 75, 100]) {
      const p = pose("chair-rise", t);
      expect(p.left.ankle).toEqual(seated.left.ankle);
      expect(p.left.knee[0]).toBe(p.left.ankle[0]);
      expect(p.right.ankle[1]).toBeGreaterThan(p.left.ankle[1]);
      expect(p.equipment).toEqual(seated.equipment);
    }
    const start = pose("knee-extension", 0);
    const end = pose("knee-extension", 50);
    expect(end.right.knee).toEqual(start.right.knee);
    expect(end.left.ankle).toEqual(start.left.ankle);
    expect(end.right.ankle[1]).toBeCloseTo(end.right.knee[1]);
  });

  it("moves the weight with the hand while the forearm stays on the thigh", () => {
    const down = pose("wrist-curl", 0);
    const up = pose("wrist-curl", 50);
    expect(up.right.elbow).toEqual(down.right.elbow);
    expect(up.right.wrist).toEqual(down.right.wrist);
    expect(up.right.wrist[2]).toBeGreaterThan(up.right.knee[2]);
    for (const p of [down, up]) {
      const grip = p.equipment.find(({ kind }) => kind === "weight");
      if (!grip || !p.right.hand) throw new Error("Missing grip");
      expect(mix(grip.a, grip.b, 0.5)).toEqual(p.right.hand);
      expect(Math.sign(p.right.hand[1] - p.right.wrist[1])).toBe(
        p === up ? 1 : -1,
      );
    }
  });

  it("carries two weights through each raise and keeps a staggered stance in the hinge", () => {
    for (const id of [
      "overhead-press",
      "reverse-fly",
      "lateral-raise",
      "staggered-hinge",
    ] as const) {
      const start = pose(id, 0);
      const end = pose(id, 50);
      expect(end.equipment).toHaveLength(2);
      for (const s of ["left", "right"] as const) {
        const l = end[s];
        expect(l.ankle).toEqual(start[s].ankle);
        expect(
          end.equipment.some(
            ({ a, b, kind }) =>
              kind === "weight" &&
              l.hand &&
              length(diff(l.hand, mix(a, b, 0.5))) < 0.01,
          ),
        ).toBe(true);
        if (id === "overhead-press") {
          expect(l.wrist[0]).toBeCloseTo(l.elbow[0]);
          expect(l.wrist[1]).toBeGreaterThan(l.shoulder[1] + 50);
        } else if (id === "staggered-hinge") {
          expect(l.hip[2]).toBeLessThan(start[s].hip[2]);
          expect(end.right.ankle[2]).toBeLessThan(end.left.ankle[2]);
          expect(end.right.ankle[1]).toBeGreaterThan(end.left.ankle[1]);
        } else {
          expect(l.shoulder).toEqual(start[s].shoulder);
          expect(Math.abs(l.wrist[0] - l.shoulder[0])).toBeGreaterThan(50);
          expect(l.wrist[1]).toBeLessThan(l.shoulder[1]);
        }
      }
    }
  });

  it("distinguishes a knee hover, side lift and bent-knee kick on all fours", () => {
    for (const id of ["bear-hold", "hydrant", "donkey-kick"] as const) {
      const start = pose(id, 0);
      const peak = pose(id, 50);
      expect(peak.left.wrist).toEqual(start.left.wrist);
      expect(peak.right.wrist).toEqual(start.right.wrist);
      if (id === "bear-hold") {
        expect(peak.left.ankle).toEqual(start.left.ankle);
        expect(peak.right.ankle).toEqual(start.right.ankle);
        expect(peak.left.knee[1]).toBeGreaterThan(start.left.knee[1]);
        expect(peak.left.knee[1]).toBe(peak.right.knee[1]);
      } else {
        expect(peak.pelvis).toEqual(start.pelvis);
        expect(peak.left.knee).toEqual(start.left.knee);
        const leg = peak.right;
        expect(length(diff(leg.ankle, leg.hip))).toBeCloseTo(
          Math.hypot(43, 42),
        );
        if (id === "hydrant")
          expect(leg.knee[0]).toBeGreaterThan(leg.hip[0] + 25);
        else expect(leg.ankle[1]).toBeGreaterThan(leg.knee[1] + 40);
      }
    }
    const flat = pose("prone-y", 0);
    const raised = pose("prone-y", 50);
    expect(raised.pelvis).toEqual(flat.pelvis);
    for (const s of ["left", "right"] as const) {
      const l = raised[s];
      expect(l.shoulder).toEqual(flat[s].shoulder);
      expect(l.wrist[1]).toBeGreaterThan(flat[s].wrist[1]);
      expect(l.thumb?.[1]).toBeGreaterThan(l.wrist[1]);
    }
  });

  it("keeps a level plank when drawing in a knee or reaching forward", () => {
    for (const id of ["mountain-climber", "plank-reach"] as const) {
      const setup = pose(id, 0);
      const peak = pose(id, 50);
      expect(peak.pelvis).toEqual(setup.pelvis);
      expect(peak.left.wrist).toEqual(setup.left.wrist);
      expect(peak.left.ankle).toEqual(setup.left.ankle);
      if (id === "mountain-climber") {
        expect(peak.right.wrist).toEqual(setup.right.wrist);
        expect(peak.right.knee[2]).toBeGreaterThan(peak.right.hip[2] + 30);
      } else {
        expect(peak.right.ankle).toEqual(setup.right.ankle);
        expect(peak.right.wrist[2]).toBeGreaterThan(
          peak.right.shoulder[2] + 50,
        );
      }
    }
  });

  it("plants the hands before stepping back one foot at a time and reverses to stand", () => {
    const start = pose("squat-thrust", 0);
    const plank = pose("squat-thrust", 50);
    expect(pose("squat-thrust", 100)).toEqual(start);
    expect(pose("squat-thrust", 34).left.ankle).toEqual(start.left.ankle);
    expect(pose("squat-thrust", 34).right.ankle).toEqual(plank.right.ankle);
    for (let t = 0; t <= 100; t++) {
      const p = pose("squat-thrust", t);
      for (const s of ["left", "right"] as const) {
        const l = p[s];
        if (t >= 21 && t <= 79) expect(l.wrist).toEqual(plank[s].wrist);
        else expect(l.ankle).toEqual(start[s].ankle);
        expect(length(diff(l.knee, l.hip))).toBeCloseTo(43);
        expect(length(diff(l.elbow, l.wrist))).toBeCloseTo(26);
      }
    }
  });
});

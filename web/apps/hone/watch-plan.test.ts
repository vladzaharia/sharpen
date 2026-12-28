import { describe, expect, it } from "vitest";
import { workouts } from "../../../src/training/away/presets";
import { defaultSheet } from "../../../src/training/away/session";
import { awaySkills } from "../../../src/training/away/skills";
import type { Workout } from "../../../src/training/away/workout";
import { drills } from "../../../src/training/drills";
import { activity, practiceGroupLabel } from "../../../src/training/practice";
import { quickSessions } from "../../../src/training/sessions";
import { skills, stages } from "../../../src/training/skills";
import { validSetup } from "../../../src/training/summary";
import { at, layout } from "./lesson/geometry";
import { iceOffer, iceSession, strengthOffer } from "./watch-plan";

describe("Apple Watch training handoff", () => {
  it("describes the actual helpers for mixed goalie practice", () => {
    const setup = (counts: number[]) =>
      practiceGroupLabel({ people: 1, goalie: true, counts });
    expect(setup([1, 2, 1])).toBe("Goalie solo or with 1 skater");
    expect(setup([3, 1])).toBe("Goalie solo or with 2 skaters");
    expect(setup([1, 2, 3])).toBe("1 goalie, up to 2 skaters");
    expect(setup([2, 3])).toBe("1 goalie + 1 or 2 skaters");
  });
  it("places the selected stage and jersey on the matching ice, including number zero", () => {
    for (const [i, d] of drills.entries())
      for (const goalie of [true, false])
        for (const people of [1, 2, 3]) {
          if (!validSetup(i, people, goalie)) continue;
          const offer = iceOffer(iceSession(d.title, [i], people, goalie), "0");
          expect(offer.recipe).toEqual({
            kind: "hockey",
            drills: [i],
            counts: [people],
            goalie,
          });
          expect(offer.intervals).toMatchObject([
            { card: 0, seconds: d.minutes * 60, rest: 0 },
          ]);
          const diagram = offer.cards[0]?.map;
          const scene = activity(i, people, goalie).pair.show;
          const actors = layout(scene, false).actors;
          expect(diagram?.beats).toHaveLength(3);
          expect(diagram?.beats[1]).toBe(offer.cards[0]?.cue);
          expect(diagram?.routes.map((r) => r.read)).toEqual(
            actors.map((a) => at(a.frames, scene.decision)),
          );
          expect(diagram?.routes.every((r) => r.points.length > 0)).toBe(true);
          expect(
            diagram?.routes.some((r) => r.label === "0"),
            d.title,
          ).toBe(true);
        }
  });
  it("carries complete skill progressions, setups, goalie pace and every preset within the wrist payload budget", () => {
    const offers = skills.map((skill) => {
      const steps = stages(skill);
      const offer = iceOffer(
        {
          title: skill.title,
          goalie: skill.goalie,
          stages: steps,
          skill: skill.cue,
        },
        "00",
      );
      expect(offer.recipe).toEqual({
        kind: "hockey",
        drills: steps.map((s) => s.i),
        counts: steps.map((s) => s.count),
        goalie: skill.goalie,
      });
      expect(offer.cards.length).toBe(steps.length);
      if (skill.goalie)
        for (const card of offer.cards)
          expect(card.setup).toMatch(/[Nn]o shots|[Ll]ow shots|[Ss]low feeds/);
      return offer;
    });
    for (const { title, setup, drills } of quickSessions)
      offers.push(
        iceOffer(iceSession(title, drills, setup.people, setup.goalie), "19"),
      );
    for (const w of workouts) {
      const sheet = defaultSheet(w.id);
      if (!sheet) throw Error(w.id);
      const offer = strengthOffer(sheet, "kg", w.title);
      expect(offer.recipe).toMatchObject({ name: w.title });
      expect(offer.unit).toBe("kg");
      expect(offer.intervals.length).toBe(
        sheet.lines.reduce((n, l) => n + l.sets.length, 0),
      );
      offers.push(offer);
    }
    for (const offer of offers) {
      const json = JSON.stringify(offer);
      expect(new TextEncoder().encode(json).length).toBeLessThan(56000);
      expect(json).not.toMatch(
        /"(note|url|roster|participants|clip|source|order|idKey)":/,
      );
    }
  });
  it("takes each off-ice skill cue into the matching exercise in its suggested workout", () => {
    for (const skill of awaySkills) {
      const sheet = defaultSheet(skill.workout);
      if (!sheet) throw Error(skill.id);
      const offer = strengthOffer(sheet, "kg", sheet.name, skill);
      expect(offer.title).toBe(sheet.name);
      const teaching = offer.cards.filter((c) => c.steps.includes(skill.cue));
      expect(teaching.length).toBeGreaterThan(0);
      expect(
        teaching.every((c) => skill.moves.some((m) => m.title === c.title)),
      ).toBe(true);
    }
  });
  it("alternates supersets, strips private text and leaves the source sheet intact", () => {
    const sheet: Workout = {
      name: "Private label",
      note: "Private memory",
      lines: [
        {
          id: "squat",
          pair: true,
          rest: 45,
          note: "Private note",
          sets: [{ value: 8, order: 90 }, { value: 6 }],
        },
        { id: "wall-sit", rest: 30, sets: [{ value: 15 }, { value: 20 }] },
      ],
    };
    const offer = strengthOffer({ ...sheet, id: "saved-1" }, "lb");
    expect(offer.unit).toBe("lb");
    expect(offer.recipe).toMatchObject({ saved: "saved-1" });
    expect(offer.intervals.map((s) => [s.card, s.seconds, s.rest])).toEqual([
      [0, 0, 0],
      [1, 15, 30],
      [0, 0, 0],
      [1, 20, 0],
    ]);
    expect(JSON.stringify(offer)).not.toMatch(/Private|order/);
    expect(sheet.lines[0]?.sets[0]?.order).toBe(90);
  });
});

import { describe, expect, it } from "vitest";
import { variants } from "../src/training/motion";
import {
  activity,
  drills,
  planIDs,
  previewDrill,
  turnList,
} from "../src/training/practice";
import { fitsSession, validSetup } from "../src/training/summary";

describe("shared ice", () => {
  it("reserves moving catches for a clear lane, even with a film priority", () => {
    for (const n of [1, 2, 3]) {
      const plan = { n, g: false, minutes: 30, priority: [2, 14] };
      expect(planIDs(plan)[0]).toBe(2);
      for (const basics of [false, true]) {
        const small = planIDs({ ...plan, area: "Small area", basics });
        expect(small).not.toContain(2);
        expect(small[0]).toBe(14);
        expect(
          fitsSession(2, { people: n, goalie: false, small: true, basics }),
        ).toBe(false);
      }
    }
  });

  it("keeps one skater moving in a clear side lane and the others waiting", () => {
    for (const i of [10, 19]) {
      const x = activity(i, 3, false);
      expect(x.setup).toContain(
        "Use a clear side lane away from shots. Leave room to brake.",
      );
      expect(
        turnList(x, [1, 2, 3], 1).map(({ name, letter }) => [name, letter]),
      ).toEqual([
        [2, "A"],
        [3, ""],
        [1, ""],
      ]);
      expect(x.rotation).toContain("Wait outside the active lane.");
    }
  });

  it("keeps the goalie in full gear while the two partners trade roles", () => {
    const x = activity(7, 3, true);
    expect(x.gear).toBe("1 net, 1 puck, full goalie gear");
    expect(x.rotation).toContain("G stays in net.");
    expect(turnList(x, [1, 2], 1)).toEqual([
      { name: 2, letter: "A", role: "Pass" },
      { name: 1, letter: "B", role: "Receive" },
    ]);
    const depth = activity(28, 1, true);
    expect(depth.progression).toContain("Move your mark");
    expect(depth.steps.join(" ")).toContain(
      "Return to your marked starting depth.",
    );
    expect(depth.pair.show.beats[2]).toBe(
      "Return to your marked starting depth.",
    );
  });
});

describe("setup-specific instructions", () => {
  it("resolves the technique for every illustrated variation and leaves full plays intact", () => {
    const seen = new Set<string>();
    for (const [i, base] of drills.entries()) {
      for (const n of [1, 2, 3]) {
        for (const goalie of [false, true]) {
          if (!validSetup(i, n, goalie)) continue;
          const x = activity(i, n, goalie);
          expect(x.space[1]).toContain("Check rink rules before setting up.");
          const variant = variants[x.idKey];
          if (!variant) continue;
          seen.add(x.idKey);
          expect(x.why, x.idKey).toBe(variant.why);
          expect(x.fix, x.idKey).toBe(variant.fix);
          expect(x.fix, x.idKey).not.toBe(base.fix);
          expect(activity(i, n, goalie, true).fix).toBe(base.fix);
          const labels = Object.keys(variant.show.tracks).map((id) =>
            id.replace(/^-/, ""),
          );
          for (const role of x.fix.match(/\b[ABCG]\b/g) ?? [])
            expect(labels, x.idKey).toContain(role);
        }
      }
    }
    expect(seen).toEqual(new Set(Object.keys(variants)));
  });

  it("keeps paired passes, solo banks and shot placement separate", () => {
    expect(previewDrill(6)?.idKey).toBe("d6");
    expect(previewDrill(6)?.roles).toEqual(["Shoot", "Feed"]);
    for (const choice of [{ count: 1 }, { basics: true }]) {
      const solo = previewDrill(6, choice);
      expect(solo?.idKey).toBe("s6");
      expect(solo?.target).toContain("Score shot placement only.");
      expect(solo?.fix).toContain("sweep through it in one motion");
      // With a goalie in net it is the goalie who learns.
      expect(activity(6, 2, true).fix).toContain("watch the puck");
    }
    for (const n of [2, 3]) {
      const pair = activity(2, n, false);
      expect(pair.target).toContain("6 of 8 playable feeds");
      expect([pair.target, ...pair.steps].join(" ")).not.toMatch(/solo|bank/i);
    }
    expect(activity(2, 1, false).target).toContain(
      "A bank cannot test timing with a passer.",
    );
  });

  it("keeps skater cues out of goalie footwork and uses unambiguous change calls", () => {
    for (const n of [1, 2]) {
      expect(activity(7, n, false).fix).toBe(
        "Keep the pass flat and outside the crease.",
      );
      expect(activity(7, n, true).fix).toBe(
        "Find the cone first. Push across and stop square to its line.",
      );
    }
    for (const n of [2, 3]) {
      const calls = activity(38, n, false).steps.join(" ");
      expect(calls).toContain("“uncovered”");
      expect(calls).not.toContain("“open”");
    }
  });
});

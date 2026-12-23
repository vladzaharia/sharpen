import { describe, expect, it } from "vitest";
import {
  firstWay,
  gaps,
  happened,
  heldSwitch,
  nearestStudy,
  neighbor,
  outcome,
  stopKey,
  stripWindow,
} from "./way";

const entries = [
  { at: 10, name: "Pass" },
  { at: 12, name: "Shift 1", shift: 0 },
  { at: 30, stamp: 32, name: "Goal" },
];

describe("the ways to watch", () => {
  it("shows the film to whoever asked to watch, a player too", () => {
    expect(firstWay(undefined, false)).toBe("film");
    expect(firstWay({ selection: 17 } as never, false)).toBe("film");
  });

  it("comes back to the view that was left", () => {
    expect(firstWay({ mode: "line" } as never, false)).toBe("line");
    expect(firstWay({ mode: "heat" } as never, false)).toBe("heat");
    expect(firstWay(undefined, true)).toBe("question");
  });

  it("opens on the ice where the page asked for the player's view", () => {
    expect(firstWay(undefined, false, undefined, true)).toBe("line");
    expect(firstWay({ mode: "heat" } as never, false, undefined, true)).toBe(
      "heat",
    );
    expect(firstWay(undefined, true, undefined, true)).toBe("question");
  });

  it("names what happened only while it is news, and never a shift", () => {
    expect(happened(entries, 9)).toBeUndefined();
    expect(happened(entries, 13)?.name).toBe("Pass");
    expect(happened(entries, 31)).toBeUndefined();
    expect(happened(entries, 32)?.name).toBe("Goal");
  });

  it("steps from moment to moment", () => {
    expect(neighbor(entries, 11, 1)?.name).toBe("Goal");
    expect(neighbor(entries, 11, -1)).toBeUndefined();
    expect(neighbor(entries, 32, -1)?.name).toBe("Pass");
    expect(neighbor(entries, 32, 1)).toBeUndefined();
  });

  it("passes over the stretches with the puck", () => {
    const held = [
      { at: 10, name: "Pass" },
      { at: 14, end: 18, name: "Loose puck", control: "loose" as const },
      { at: 20, end: 24, name: "Our puck", control: "ours" as const },
      { at: 30, name: "Shot" },
    ];
    expect(neighbor(held, 11, 1)?.name).toBe("Shot");
    expect(neighbor(held, 33, -1)?.name).toBe("Shot");
    expect(neighbor(held, 29, -1)?.name).toBe("Pass");
    expect(happened(held, 21)).toBeUndefined();
  });

  it("goes on from an open question whose approach is showing", () => {
    const asked = [
      { at: 10, name: "Pass" },
      { at: 37, name: "Outlet", moment: { id: "c-1", start: 33 } },
      { at: 50, name: "Shot" },
    ] as unknown as Parameters<typeof neighbor>[0];
    expect(neighbor(asked, 33, 1, "c-1")?.name).toBe("Shot");
    // Away from its approach the question is ahead again.
    expect(neighbor(asked, 12, 1, "c-1")?.name).toBe("Outlet");
    expect(neighbor(asked, 33, -1, "c-1")?.name).toBe("Pass");
  });

  it("knows a question again when the same answer is read twice", () => {
    const read = () => [{ id: "c-1" }, { start: 12 }] as const;
    expect(stopKey(read()[0])).toBe(stopKey(read()[0]));
    expect(stopKey(undefined, read()[1])).toBe(stopKey(undefined, read()[1]));
    expect(stopKey(read()[0])).not.toBe(stopKey({ id: "c-2" }));
    expect(stopKey()).toBeUndefined();
  });

  it("keeps the playhead of a long film in the middle, except at its ends", () => {
    const game = { start: 0, end: 3600 };
    expect(stripWindow(game, 100)).toEqual({ start: 85, end: 115 });
    expect(stripWindow(game, 3)).toEqual({ start: 0, end: 30 });
    expect(stripWindow(game, 3599)).toEqual({ start: 3570, end: 3600 });
    expect(stripWindow({ start: 5, end: 40 }, 6)).toEqual({
      start: 5,
      end: 40,
    });
  });

  it("finds where there is no film", () => {
    expect(
      gaps([
        { start: 0, end: 10 },
        { start: 10, end: 20 },
        { start: 25, end: 40 },
      ]),
    ).toEqual([{ start: 20, end: 25 }]);
  });

  it("says how the game ended", () => {
    const goals = (us: number, them: number) => [
      ...Array(us).fill({ forTeam: true }),
      ...Array(them).fill({ forTeam: false }),
    ];
    expect(outcome(goals(4, 2))).toBe("Won 4–2");
    expect(outcome(goals(0, 1))).toBe("Lost 0–1");
    expect(outcome(goals(2, 2))).toBe("Tied 2–2");
  });

  it("opens the next question, or the last one after it", () => {
    const highlight = {} as never;
    const list = [
      { at: 5, name: "Zone entry", highlight },
      { at: 20, name: "Rush", highlight },
      { at: 40, name: "Goal" },
    ];
    expect(nearestStudy(list, 0)?.name).toBe("Zone entry");
    expect(nearestStudy(list, 12)?.name).toBe("Rush");
    expect(nearestStudy(list, 60)?.name).toBe("Rush");
    expect(nearestStudy([{ at: 1, name: "Goal" }], 0)).toBeUndefined();
  });
});

describe("a key held down", () => {
  it("turns a switch once", () => {
    for (const key of [" ", "k", "f", "F", "m", "a", "s"]) {
      expect(heldSwitch({ key, repeat: false })).toBe(false);
      expect(heldSwitch({ key, repeat: true })).toBe(true);
    }
  });
  it("goes on moving the film", () => {
    for (const key of ["ArrowLeft", "ArrowRight", "j", "l", ",", ".", "+", "-"])
      expect(heldSwitch({ key, repeat: true })).toBe(false);
  });
});

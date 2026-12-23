import { describe, expect, it } from "vitest";
import {
  kinds,
  marked,
  readFilter,
  reviewEvents,
  writeFilter,
} from "./event-filter";
import { gameLog } from "./game-log";
import type { Jump } from "./timeline";

const highlight = (kind: string, at: number) =>
  ({ name: kind, at, end: at + 2, highlight: { kind } }) as unknown as Jump;
const goal: Jump = { name: "Goal for · 1–0", at: 5, goal: true };
const held: Jump = { name: "Our puck", at: 7, end: 9, control: "ours" };

describe("Kinds and views of the events", () => {
  it("opens what was saved before the two choices were apart", () => {
    expect(readFilter("coach")).toEqual({ kind: "coach", view: "game" });
    expect(readFilter("visible")).toEqual({ kind: "all", view: "visible" });
    expect(readFilter("shifts")).toEqual({ kind: "all", view: "game" });
  });

  it("reads back what it writes", () => {
    for (const { id: kind } of kinds)
      for (const view of ["game", "mine", "ice", "visible"] as const)
        expect(readFilter(writeFilter({ kind, view }))).toEqual({ kind, view });
  });

  it("shows stretches on the puck only with the puck, and a save as no goal", () => {
    const log = gameLog(
      [
        {
          id: "x",
          items: [
            goal,
            held,
            highlight("save", 10),
            highlight("shot", 12),
            highlight("takeaway", 14),
          ],
        },
      ] as unknown as Parameters<typeof gameLog>[0],
      [{ start: 0, end: 20 }],
    );
    const names = (filter: string) =>
      reviewEvents(log, filter).map((entry) => entry.name);
    expect(names("all")).not.toContain(held.name);
    expect(names("goals")).toEqual([goal.name]);
    expect(names("shots")).toEqual(["shot"]);
    expect(names("moves")).toEqual(["save", "shot", "takeaway"]);
  });

  it("sets the same kind apart on the line of the game", () => {
    expect(marked("mine+shots")).toBe("shot");
    expect(marked("goals")).toBe("goal");
    expect(marked("ice")).toBeUndefined();
  });
});

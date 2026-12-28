import { describe, expect, it } from "vitest";
import { quickSessions } from "../../../src/training/sessions";
import { iceLine, nextSession } from "./library-next";
import { sessionRows } from "./library-words";
import { draftOf, longer } from "./practice/session";

const next = { startsAt: Date.UTC(2026, 11, 19, 20) / 1000, kind: "game" };

describe("the session for the next ice", () => {
  const rows = sessionRows({}, false);

  it("leads with the session holding most of what is worked on", () => {
    const wanted = quickSessions[rows[3]?.i ?? 0]?.drills ?? [];
    const lead = nextSession(rows, [...wanted]);
    expect(lead?.session.drills).toEqual(expect.arrayContaining([...wanted]));
  });

  it("leads with the first of the list when nothing is worked on", () => {
    expect(nextSession(rows, [])?.i).toBe(rows[0]?.i);
  });

  it("names the day, and for a Captain only a practice", () => {
    expect(iceLine(next, false)).toBe("For Sat Dec 19, 2026");
    expect(iceLine(next, true)).toBeUndefined();
    expect(iceLine({ ...next, kind: "practice" }, true)).toBe(
      "For Sat Dec 19, 2026",
    );
    expect(iceLine(undefined, false)).toBeUndefined();
  });

  it("gives the minutes a plan needs to take one drill more", () => {
    const plan = draftOf(null);
    expect(longer(plan, 16)).toBeUndefined();
    const short = { ...plan, setup: { ...plan.setup, minutes: 10 } };
    expect(longer({ ...short, drills: [16, 21, 8] }, 9)).toBeGreaterThan(10);
    expect(longer({ ...plan, drills: [16] }, 16)).toBeUndefined();
  });
});

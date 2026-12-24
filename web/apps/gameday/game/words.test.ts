import { describe, expect, it } from "vitest";
import { lineupTitle, standOf } from "./words";

const score = { goalsFor: 3, goalsAgainst: 1 };

describe("how a game stands", () => {
  it("is ahead until it starts, then on", () => {
    expect(standOf({ stage: "scheduled" as never }, false).kind).toBe("ahead");
    expect(standOf({ stage: "scheduled" as never }, true).kind).toBe("on");
  });
  it("says what became of a game nobody played", () => {
    expect(standOf({ stage: "cancelled" }, true)).toEqual({
      kind: "off",
      word: "Cancelled",
    });
    expect(standOf({ stage: "postponed" }, false)).toEqual({
      kind: "off",
      word: "Postponed",
    });
  });
  it("puts a score on the seam, our goals first", () => {
    expect(
      standOf({ stage: "final", result: { ...score, decidedIn: "OT" } }, true),
    ).toEqual({ kind: "played", seam: "3–1", score: true, word: "Final, OT" });
  });
  it("never makes up a score", () => {
    const none = { goalsFor: null, goalsAgainst: null };
    expect(standOf({ stage: "final", result: none }, true)).toMatchObject({
      seam: "Final",
      line: "No score reported",
    });
    expect(standOf({ stage: "ended" }, true)).toMatchObject({
      seam: "Played",
      line: "No score reported",
    });
    expect(standOf({ stage: "ended", practice: true }, true)).toEqual({
      kind: "played",
      seam: "Played",
      word: "Played",
    });
  });
  it("names a forfeit and who it went to", () => {
    const bare = standOf({ stage: "forfeit" }, true);
    expect(bare).toMatchObject({ seam: "Forfeit" });
    expect(bare).not.toHaveProperty("line", expect.anything());
    expect(
      standOf(
        { stage: "forfeit", result: { goalsFor: 1, goalsAgainst: 0 } },
        true,
      ),
    ).toMatchObject({ seam: "Forfeit", line: "Won 1–0 by forfeit" });
  });
});

describe("what heads the lineup", () => {
  const ahead = { enabled: true, over: false, off: false };
  it("follows what the team has been shown", () => {
    expect(lineupTitle(ahead)).toBe("No lineup yet");
    expect(lineupTitle({ ...ahead, off: true })).toBe("No lineup");
    expect(lineupTitle({ ...ahead, over: true })).toBe("No lineup");
    expect(lineupTitle({ ...ahead, roster: { state: "draft" } })).toBe(
      "Draft lineup",
    );
    expect(
      lineupTitle({ ...ahead, roster: { state: "published", published: {} } }),
    ).toBe("Published lineup");
    expect(lineupTitle({ ...ahead, roster: { state: "published" } })).toBe(
      "Lineup",
    );
  });
  it("is who is in when the team makes no lineups", () => {
    expect(lineupTitle({ ...ahead, enabled: false })).toBe("Who’s in");
    expect(
      lineupTitle({ ...ahead, enabled: false, over: true }),
    ).toBeUndefined();
  });
});

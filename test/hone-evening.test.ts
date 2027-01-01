import { describe, expect, it } from "vitest";
import { evenings } from "../src/team/coaching/evening";

// 11:30 PM on December 6 in Los Angeles, already the 7th in UTC.
const late = Date.parse("2026-12-07T07:30:00Z") / 1000;
const archive = "scrimmage-2026-12-06";
const session = { date: "2026-12-06", startsAt: late, endsAt: late + 3600 };
const replay = (game: string, kind = "scrimmage", startsAt = late) => ({
  game,
  kind,
  startsAt,
  seconds: 3600,
});
const of = (
  replays: object[],
  more: object = { scrimmages: { sessions: [session] } },
) =>
  evenings({ replays, ...more } as unknown as Parameters<typeof evenings>[0]);

describe("one evening known twice", () => {
  it("is one date under the game's own id, on the club's day", () => {
    const one = of([replay("own")]);
    expect(one.id(archive)).toBe("own");
    expect(one.session("own")?.date).toBe("2026-12-06");
    expect(one.session(archive)?.date).toBe("2026-12-06");
  });
  it("knows the game from what was reviewed", () => {
    const one = of([], {
      scrimmages: { sessions: [session] },
      evidence: {
        team: [{ games: [{ id: "own", at: late, session: "scrimmage" }] }],
        players: [],
      },
    });
    expect(one.id(archive)).toBe("own");
  });
  it("keeps two scrimmages of a day apart", () => {
    const one = of([replay("own"), replay("second")]);
    expect(one.id(archive)).toBe(archive);
    expect(one.session("own")).toBeUndefined();
  });
  it("never pairs a league game or a practice", () => {
    const one = of([replay("league", "game"), replay("drills", "practice")]);
    expect(one.id(archive)).toBe(archive);
    expect(one.session("league")).toBeUndefined();
  });
  it("pairs nothing without an archive", () => {
    const one = of([replay("own")], {});
    expect(one.id("own")).toBe("own");
    expect(one.session("own")).toBeUndefined();
  });
  it("counts the day in the club's zone", () => {
    const one = evenings(
      {
        replays: [replay("own")],
        scrimmages: { sessions: [session] },
      } as unknown as Parameters<typeof evenings>[0],
      "UTC",
    );
    expect(one.id(archive)).toBe(archive);
  });
  it("asks the times as well as the day", () => {
    const noon = of([replay("noon", "scrimmage", late - 11 * 3600)]);
    expect(noon.id(archive)).toBe(archive);
    // A film started before the session still overlaps it.
    const early = of([replay("early", "scrimmage", late - 600)]);
    expect(early.id(archive)).toBe("early");
  });
  it("takes no drop-in for a game", () => {
    expect(of([replay("ice-drop-in")]).id(archive)).toBe(archive);
    expect(of([replay("own"), replay("ice-drop-in")]).id(archive)).toBe("own");
  });
});

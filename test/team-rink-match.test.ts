import { describe, expect, it } from "vitest";
import { zonedEpoch } from "../src/stick-puck/time";
import {
  localDate,
  MATCH_WINDOW_SECONDS,
  type MatchEvent,
  type MatchGame,
  matchEvents,
} from "../src/team/rink/match";

const ZONE = "America/Los_Angeles";
/** An instant from a Los Angeles wall time; the tests only use unambiguous ones. */
const at = (date: string, time: string): number =>
  zonedEpoch(date, time, ZONE) as number;
const event = (id: string, date: string, time: string): MatchEvent => ({
  id,
  startsAt: at(date, time),
});
const game = (id: string, date: string, time: string): MatchGame => ({
  id,
  startsAt: at(date, time),
});
const run = (
  events: MatchEvent[],
  games: MatchGame[],
  held: Record<string, string> = {},
) => matchEvents({ zone: ZONE, events, games, held });
const pairs = (result: ReturnType<typeof run>) =>
  Object.fromEntries(result.matched.map((m) => [m.eventId, m.gameId]));

describe("matching rink events to games", () => {
  it("pairs an event with the game on its date within ninety minutes", () => {
    const result = run(
      [event("e1", "2026-12-10", "19:00")],
      [game("g1", "2026-12-10", "19:30")],
    );
    expect(result).toEqual({
      matched: [{ eventId: "e1", gameId: "g1", how: "auto" }],
      ties: [],
      unmatched: [],
    });
  });

  it("leaves an event alone when no game is that close", () => {
    const result = run(
      [event("e1", "2026-12-10", "19:00")],
      [game("g1", "2026-12-10", "21:00"), game("g2", "2026-12-11", "19:00")],
    );
    expect(result.matched).toEqual([]);
    expect(result.unmatched).toEqual(["e1"]);
    expect(MATCH_WINDOW_SECONDS).toBe(5400);
  });

  it("pairs a doubleheader in time order whichever way the lists arrive", () => {
    const games = [
      game("late", "2026-12-10", "20:00"),
      game("early", "2026-12-10", "17:00"),
    ];
    const events = [
      event("e-late", "2026-12-10", "19:50"),
      event("e-early", "2026-12-10", "17:10"),
    ];
    expect(pairs(run(events, games))).toEqual({
      "e-early": "early",
      "e-late": "late",
    });
    expect(pairs(run([...events].reverse(), [...games].reverse()))).toEqual({
      "e-early": "early",
      "e-late": "late",
    });
  });

  it("leaves a tie for a person when an event is as near to two games", () => {
    const result = run(
      [event("e1", "2026-12-10", "19:00")],
      [game("g1", "2026-12-10", "18:30"), game("g2", "2026-12-10", "19:30")],
    );
    expect(result.matched).toEqual([]);
    expect(result.ties).toEqual([{ eventId: "e1", gameIds: ["g1", "g2"] }]);
    expect(result.unmatched).toEqual([]);
  });

  it("ties both events that want one game and gives that game to no one else", () => {
    const result = run(
      [
        event("e1", "2026-12-10", "18:30"),
        event("e2", "2026-12-10", "19:30"),
        event("e3", "2026-12-10", "21:00"),
      ],
      [game("g1", "2026-12-10", "19:00")],
    );
    expect(result.matched).toEqual([]);
    expect(result.ties.map((t) => t.eventId).sort()).toEqual(["e1", "e2"]);
    expect(result.ties.every((t) => t.gameIds.join() === "g1")).toBe(true);
    expect(result.unmatched).toEqual(["e3"]);
  });

  it("keeps a stored pair whatever the times now say, and offers its game to no one else", () => {
    const result = run(
      [
        event("moved", "2026-12-10", "23:00"),
        event("other", "2026-12-10", "18:55"),
      ],
      [game("g1", "2026-12-10", "19:00")],
      { moved: "g1" },
    );
    expect(result.matched).toEqual([
      { eventId: "moved", gameId: "g1", how: "sticky" },
    ]);
    expect(result.unmatched).toEqual(["other"]);
  });

  it("follows a reschedule that keeps the event id", () => {
    const first = run(
      [event("e1", "2026-12-10", "19:00")],
      [game("g1", "2026-12-10", "19:00")],
    );
    expect(pairs(first)).toEqual({ e1: "g1" });
    const later = run(
      [event("e1", "2026-12-12", "07:00")],
      [game("g1", "2026-12-10", "19:00")],
      {
        e1: "g1",
      },
    );
    expect(later.matched).toEqual([
      { eventId: "e1", gameId: "g1", how: "sticky" },
    ]);
  });

  it("follows a reschedule that brings a new event id once the game is free and the time is near", () => {
    const result = run(
      [event("e2", "2026-12-10", "20:15")],
      [game("g1", "2026-12-10", "19:00")],
    );
    expect(result.matched).toEqual([
      { eventId: "e2", gameId: "g1", how: "auto" },
    ]);
  });

  it("goes by the local date, not the UTC date", () => {
    // 19:00 on Dec 10 in Los Angeles is Dec 11 in UTC.
    const evening = event("e1", "2026-12-10", "19:00");
    expect(localDate(evening.startsAt, ZONE)).toBe("2026-12-10");
    expect(localDate(evening.startsAt, "UTC")).toBe("2026-12-11");
    expect(pairs(run([evening], [game("g1", "2026-12-10", "19:30")]))).toEqual({
      e1: "g1",
    });
    // Within ninety minutes, but across midnight: not the same date.
    const late = run(
      [event("e1", "2026-12-10", "23:50")],
      [game("g1", "2026-12-11", "00:20")],
    );
    expect(late.unmatched).toEqual(["e1"]);
  });

  it("holds across the clocks going forward", () => {
    const result = run(
      [event("e1", "2026-03-08", "19:00")],
      [game("g1", "2026-03-08", "19:30")],
    );
    expect(pairs(result)).toEqual({ e1: "g1" });
  });

  it("pairs a doubleheader on the day the clocks go back", () => {
    const result = run(
      [event("e1", "2026-11-01", "17:00"), event("e2", "2026-11-01", "20:00")],
      [game("g1", "2026-11-01", "17:15"), game("g2", "2026-11-01", "20:15")],
    );
    expect(pairs(result)).toEqual({ e1: "g1", e2: "g2" });
  });

  it("keeps the local date of a game at 00:30 and one at 23:30 on both clock-change days", () => {
    for (const day of ["2026-03-08", "2026-11-01"]) {
      expect(localDate(at(day, "00:30"), ZONE)).toBe(day);
      expect(localDate(at(day, "23:30"), ZONE)).toBe(day);
    }
  });

  it("falls back to the nearest game when an equal-sized day does not pair in order", () => {
    const result = run(
      [event("e1", "2026-12-10", "10:00"), event("e2", "2026-12-10", "20:00")],
      [game("g1", "2026-12-10", "19:00"), game("g2", "2026-12-10", "21:00")],
    );
    expect(result.matched).toEqual([]);
    expect(result.ties).toEqual([{ eventId: "e2", gameIds: ["g1", "g2"] }]);
    expect(result.unmatched).toEqual(["e1"]);
  });
});

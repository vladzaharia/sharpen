import { describe, expect, it } from "vitest";
import {
  editedUntil,
  type TicketFacts,
  type TicketState,
  ticketEdges,
  ticketState,
} from "../src/team/ticket/state";
import { dateClock, dayClock, nightFrom } from "../src/team/ticket/times";

const at = (iso: string) => Date.parse(iso) / 1000;
const zone = "America/Los_Angeles";
// Thu Dec 17, 2026, 9:30 PM
const START = at("2026-12-18T05:30:00Z");
const HOUR = 3600;
const DAY = 24 * HOUR;
const week = START - 5 * DAY;
const noon = at("2026-12-17T20:00:00Z");

const facts = (given: Partial<TicketFacts> = {}): TicketFacts => ({
  practice: false,
  status: "scheduled",
  startsAt: START,
  endsAt: START + HOUR,
  timeZone: zone,
  moved: null,
  rinkMovedAt: null,
  answers: 11,
  skaters: { in: 10, max: 12 },
  goalies: { in: 1, max: 1 },
  needs: { players: 8, goalies: 1 },
  linesOut: null,
  room: "",
  filled: false,
  sheet: false,
  ...given,
});
const full = { skaters: { in: 12, max: 12 } };
const noGoalie = { goalies: { in: 0, max: 1 } };

describe("the state of a ticket", () => {
  const cases: [string, Partial<TicketFacts>, number, TicketState][] = [
    ["nobody answered", { answers: 0 }, week, "announced"],
    ["somebody answered", {}, week, "answered"],
    ["the last spot is taken", full, week, "full"],
    [
      "no maximum is never full",
      { skaters: { in: 30, max: null } },
      week,
      "answered",
    ],
    ["no goalie is no hole in the week", noGoalie, week, "answered"],
    ["the last second of the week", full, noon - 1, "full"],
    ["noon of the day", full, noon, "tonight"],
    ["noon, spots open", {}, noon, "tonight_open"],
    [
      "noon, no maximum",
      { skaters: { in: 30, max: null } },
      noon,
      "tonight_open",
    ],
    [
      "the lines go out that morning",
      { ...full, linesOut: noon - 2 * HOUR },
      noon - 2 * HOUR,
      "tonight",
    ],
    [
      "the lines went out days ago",
      { ...full, linesOut: week },
      week + 60,
      "full",
    ],
    ["no goalie on the day", noGoalie, noon, "hole"],
    ["too few to play", { skaters: { in: 6, max: 12 } }, noon, "hole"],
    [
      "a team that plays without goalies",
      { ...full, ...noGoalie, needs: { players: 8, goalies: 0 } },
      noon,
      "tonight",
    ],
    ["somebody who was asked is in goal", { filled: true }, noon, "filled"],
    [
      "nothing plays a game without the goalie it needs",
      { ...noGoalie, withoutGoalie: true } as Partial<TicketFacts>,
      noon,
      "hole",
    ],
    ["the room is known", { filled: true, room: "3" }, noon, "room"],
    ["a hole goes before the room", { ...noGoalie, room: "3" }, noon, "hole"],
    ["a room known in the week waits", { room: "3" }, week, "answered"],
    ["puck drop", { ...noGoalie, room: "3" }, START, "started"],
    ["final", { status: "final" }, START + 2 * HOUR, "final"],
    ["forfeit", { status: "forfeit" }, START, "final"],
    ["the sheet is in", { status: "final", sheet: true }, START + DAY, "sheet"],
    [
      "another time",
      { moved: { at: week, from: START - HOUR } },
      week,
      "moved_time",
    ],
    [
      "two days later it is back",
      { moved: { at: week, from: START - HOUR } },
      week + 2 * DAY,
      "answered",
    ],
    ["another rink", { rinkMovedAt: week }, week + 1, "moved_rink"],
    [
      "both at once say the time",
      { moved: { at: week, from: START - HOUR }, rinkMovedAt: week },
      week,
      "moved_time",
    ],
    [
      "another day",
      { moved: { at: week, from: START - DAY } },
      week,
      "new_date",
    ],
    [
      "moved on the day itself",
      { ...full, room: "3", moved: { at: noon + HOUR, from: START - HOUR } },
      noon + HOUR,
      "moved_time",
    ],
    ["postponed", { status: "postponed" }, START + DAY, "postponed"],
    ["cancelled", { status: "cancelled", ...noGoalie }, noon, "cancelled"],
  ];
  it.each(cases)("%s", (_, given, now, state) => {
    expect(ticketState(facts(given), now)).toBe(state);
  });

  it("gives a practice no hole and no final", () => {
    const practice = (given: Partial<TicketFacts>, now: number) =>
      ticketState(facts({ practice: true, ...given }), now);
    expect(practice({ answers: 0 }, week)).toBe("announced");
    expect(practice(full, week)).toBe("full");
    expect(practice({ ...full, ...noGoalie }, noon)).toBe("tonight");
    expect(practice({ skaters: { in: 30, max: null } }, noon)).toBe(
      "tonight_open",
    );
    expect(practice({ ...full, room: "3" }, noon)).toBe("room");
    expect(practice({ ...full, room: "3" }, START + DAY)).toBe("room");
    expect(practice({ ...full, status: "final" }, START + DAY)).toBe("tonight");
    expect(practice({ status: "cancelled" }, week)).toBe("cancelled");
  });

  it("keeps a game after midnight with the evening before", () => {
    const late = at("2026-12-18T08:15:00Z");
    expect(dayClock(late, zone)).toBe("Fri 12:15 AM");
    expect(nightFrom(late, zone)).toBe(noon);
    // From 11:45 PM to 12:15 AM is another time, not another day.
    expect(
      ticketState(
        facts({ startsAt: late, moved: { at: week, from: late - HOUR / 2 } }),
        week,
      ),
    ).toBe("moved_time");
  });

  it("begins the night of an early game the evening before", () => {
    const early = at("2026-12-17T19:00:00Z");
    expect(nightFrom(early, zone)).toBe(at("2026-12-17T02:00:00Z"));
    expect(nightFrom(at("2026-12-17T23:00:00Z"), zone)).toBe(noon);
  });

  it.each([
    // [puck drop, lines out, night], summer and winter
    ["2026-07-17T04:30Z", "2026-07-14T19:00Z", "2026-07-16T19:00Z"],
    ["2026-12-18T05:30Z", "2026-12-15T20:00Z", "2026-12-17T20:00Z"],
    ["2026-07-18T18:00Z", "2026-07-14T19:00Z", "2026-07-18T01:00Z"],
    ["2026-12-19T19:00Z", "2026-12-15T20:00Z", "2026-12-19T02:00Z"],
    ["2026-07-17T04:30Z", "2026-07-16T16:00Z", "2026-07-16T16:00Z"],
    ["2026-12-18T05:30Z", "2026-12-17T17:00Z", "2026-12-17T17:00Z"],
  ])("begins the night of %s with lines at %s at %s", (start, lines, from) => {
    expect(nightFrom(at(start), zone, at(lines))).toBe(at(from));
  });

  it("changes by itself only at the moments it names", () => {
    const given = facts({ moved: { at: week, from: START - HOUR } });
    const edges = ticketEdges(given, week);
    expect(edges).toEqual([
      week + 2 * DAY,
      at("2026-12-17T08:00Z"),
      at("2026-12-17T14:00Z"),
      noon,
      START,
      editedUntil(given),
    ]);
    for (let now = week; now < START + DAY; now += HOUR / 4) {
      const before = ticketState(given, now);
      const next = ticketEdges(given, now)[0] as number;
      expect(ticketState(given, Math.min(next - 1, now + HOUR / 4 - 1))).toBe(
        before,
      );
    }
    expect(ticketEdges(facts({ status: "cancelled" }), week)).toEqual([
      editedUntil(given),
    ]);
    expect(ticketEdges(given, editedUntil(given))).toEqual([]);
  });

  it("says a time in the zone of the rink", () => {
    expect(dateClock(START, zone)).toBe("Thu Dec 17, 2026, 9:30 PM");
    expect(dateClock(START, "America/New_York")).toBe(
      "Fri Dec 18, 2026, 12:30 AM",
    );
  });
});

import { describe, expect, it, vi } from "vitest";
import { deviceKey } from "../../../src/mobile/model";
import type { CalendarItem } from "./model";
import {
  boardDays,
  eventPlan,
  gamePlan,
  markLabel,
  onDay,
  planId,
  planMark,
  tripBoard,
  weekAhead,
} from "./week-marks";

const zone = "America/Los_Angeles";
const at = (time: string) => Date.parse(`${time}-08:00`);
const item = (startsAt: string, endsAt?: string) =>
  ({
    key: "game-1",
    kind: "game",
    startsAt: at(startsAt) / 1000,
    endsAt: endsAt && at(endsAt) / 1000,
    look: { name: "Mighty Ducks", sign: null, paint: "accent" },
  }) as unknown as CalendarItem;

describe("the week board", () => {
  it("names 150 plates of a zone with a handful of formatters", () => {
    const Real = Intl.DateTimeFormat;
    const made = vi.spyOn(Intl, "DateTimeFormat");
    // biome-ignore lint/complexity/useArrowFunction: it is called with `new`.
    made.mockImplementation(function (locale, options) {
      return new Real(locale, options);
    } as typeof Intl.DateTimeFormat);
    for (let n = 0; n < 150; n++)
      planMark(
        { ...item("2026-12-11T20:30"), key: `game-${n}` },
        "2026-12-11",
        "America/Halifax",
      );
    expect(made.mock.calls.length).toBeLessThanOrEqual(3);
    made.mockRestore();
  });

  it("gives each of two plans that start together its own way there", () => {
    const row = (key: string, kind: CalendarItem["kind"]) =>
      planId({ key, kind });
    expect(row("game-9", "game")).toBe("game-9");
    expect(row("event-9", "event")).toBe(`event-${deviceKey("9")}`);
    expect(row("sharpening-a-b-2", "sharpening")).toBe(
      `cut-${deviceKey("a-b")}`,
    );
  });

  it("draws what is still on from last night from the start of today", () => {
    const mark = planMark(
      item("2026-12-10T23:00", "2026-12-11T00:30"),
      "2026-12-11",
      zone,
    );
    expect([mark.from, mark.plate?.start]).toEqual([5, 5]);
  });

  it("shows seven days across the end of a month", () => {
    expect(boardDays("2026-12-28")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
  });

  it("starts on a trip's first day when its end is not on the board", () => {
    const trip = (start: string, end: string) => ({
      start: at(start),
      end: at(end),
    });
    const inside = trip("2026-12-12T17:00:00", "2026-12-14T00:00:00");
    const past = trip("2026-12-16T17:00:00", "2026-12-19T22:00:00");
    expect(tripBoard("2026-12-11", false, inside, zone)).toBe("2026-12-11");
    expect(tripBoard("2026-12-11", false, past, zone)).toBe("2026-12-16");
    expect(tripBoard("2026-12-18", false, past, zone)).toBe("2026-12-16");
    expect(tripBoard("2026-12-11", true, inside, zone)).toBe("2026-12-12");
  });

  it("names a thing with its day and time", () => {
    expect(
      markLabel("Mighty Ducks", at("2026-12-11T20:30:00") / 1000, zone),
    ).toBe("Mighty Ducks, Fri 11, 8:30 PM");
  });

  it("holds a plan between the way there and back", () => {
    const mark = planMark(
      item("2026-12-11T20:30:00", "2026-12-11T21:45:00"),
      "2026-12-11",
      zone,
      { leave: at("2026-12-11T19:30:00"), back: at("2026-12-11T22:30:00") },
    );
    expect(mark).toMatchObject({
      from: 19.5,
      to: 22.5,
      plate: { start: 20.5, end: 21.75 },
    });
  });

  it("stands a plan of another zone at its own hour there", () => {
    // 8 PM Eastern, which is 5 PM where the reader is.
    const away = {
      ...item("2026-12-11T17:00:00", "2026-12-11T18:30:00"),
      timeZone: "America/New_York",
    };
    const mark = planMark(away, "2026-12-11", zone);
    expect(mark.label).toBe("Mighty Ducks, Fri 11, 8:00 PM");
    expect(mark).toMatchObject({ from: 20, to: 21.5 });
  });

  it("gives an hour to what has no end, past midnight too", () => {
    expect(
      planMark(item("2026-12-11T23:30:00"), "2026-12-11", zone),
    ).toMatchObject({ from: 23.5, to: 24.5 });
  });
});

describe("the week above a list", () => {
  const now = at("2026-12-10T09:00") / 1000;
  const event = (id: string, start: string, cancelled = false) =>
    eventPlan(
      {
        id,
        title: "Skate sharpening social",
        place: "",
        teamName: "Mighty Ducks",
        startsAt: at(start) / 1000,
        endsAt: at(start) / 1000 + 3600,
        cancelled,
      },
      now,
    );
  const marks = (plans: ReturnType<typeof event>[]) =>
    weekAhead(plans, now, zone)?.days.map(({ marks }) => marks.length);

  it("runs seven days from today", () => {
    const plans = [
      event("a", "2026-12-12T18:00"),
      event("b", "2026-12-12T21:00", true),
      event("c", "2026-12-25T18:00"),
    ];
    expect(weekAhead(plans, now, zone)?.first).toBe("2026-12-10");
    expect(marks(plans)).toEqual([0, 0, 2, 0, 0, 0, 0]);
  });

  it("starts on the next thing when seven days are free", () => {
    const plans = [event("c", "2026-12-25T18:00")];
    expect(weekAhead(plans, now, zone)?.first).toBe("2026-12-25");
    expect(marks(plans)).toEqual([1, 0, 0, 0, 0, 0, 0]);
  });

  it("is not there with nothing ahead", () => {
    expect(weekAhead([], now, zone)).toBeNull();
    expect(weekAhead([event("z", "2026-12-09T18:00")], now, zone)).toBeNull();
  });

  it("keeps last night on the first row while it is on", () => {
    const late = event("late", "2026-12-09T23:30");
    late.endsAt = at("2026-12-10T10:00") / 1000;
    expect(marks([late])).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(onDay(late, "2026-12-10", "2026-12-10", zone)).toBe(true);
  });

  it("plates a game in the Calendar's paint", () => {
    const game = {
      id: "g",
      state: "scheduled",
      kind: "game",
      startsAt: at("2026-12-10T20:30") / 1000,
      endsAt: at("2026-12-10T21:45") / 1000,
      timeZone: zone,
      opponent: "Kraken",
      teamName: "Mighty Ducks",
      duties: [],
    } as unknown as Parameters<typeof gamePlan>[0];
    expect(gamePlan(game, now)).toMatchObject({
      key: "game-g",
      look: { paint: "accent" },
    });
  });
});

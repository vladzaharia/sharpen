import { Temporal } from "@js-temporal/polyfill";
import { expect, it } from "vitest";
import { gameDestination } from "../player/game-search";
import {
  calendarDay,
  calendarGrid,
  calendarRange,
  calendarTime,
  calendarWindow,
  dayButtonLabel,
} from "./dates";
import { calendarSearch, calendarSelection } from "./search";

const epoch = (date: string) =>
  Temporal.Instant.from(date).epochMilliseconds / 1000;

it("keeps only bounded calendar choices on both game links and returns", () => {
  const selection = {
    day: "2028-02-29",
    view: "month",
    mode: "all",
    types: "team,drop-in",
    include: "practice",
    teams: "club-a,club-b",
    rinks: "first,second",
    region: "north",
  };
  const query = {
    ...selection,
    origin: "schedule",
    team: "stranger",
    redirect: "//other.site",
    tab: "game",
    guild: "another",
  };
  expect(calendarSelection(query)).toEqual(selection);
  expect(gameDestination(query).search).toEqual(selection);
  expect(
    calendarSearch(selection, {
      types: ["team", "drop-in", "team"],
      mode: "all",
      include: ["practice"],
      rinks: ["first", "second"],
      teams: ["club-a", "club-b"],
      region: "north",
    }),
  ).toEqual(selection);
  expect(
    calendarSelection({
      day: "2027-02-29",
      view: 1,
      mode: ["all"],
      types: "game,undefined",
      include: "practice",
      teams: "a,/b",
      rinks: "x".repeat(129),
      region: ".",
    }),
  ).toEqual({});
  expect(
    calendarSelection({
      day: "2026-12-25T12:00:00Z",
      types: ["team"],
      rinks: "first,,second",
      teams: 42,
      include: "constructor",
    }),
  ).toEqual({});
});

it("uses the real civil date and a spoken name starting with the visible weekday and number", () => {
  const evening = epoch("2026-12-13T07:35Z");
  expect(calendarDay(evening, "America/Los_Angeles")).toBe("2026-12-12");
  expect(calendarDay(evening, "America/New_York")).toBe("2026-12-13");
  expect(dayButtonLabel(Temporal.PlainDate.from("2026-12-12"))).toBe(
    "Sat 12 December 2026",
  );
});

it("keeps the selected day while switching views and covers every visible date across the year", () => {
  const today = "2026-12-31";
  const agenda = calendarRange({}, today);
  const month = calendarRange({ day: agenda.day, view: "month" }, "2027-01-01");
  expect(calendarWindow(agenda)).toEqual({ from: today, to: "2027-01-06" });
  expect(calendarWindow(month)).toEqual({ from: today, to: today });
  expect(agenda.to).toBe("2027-01-06");
  expect(calendarGrid(today, false).from.toString()).toBe("2026-12-27");
  expect(calendarGrid(today, true).from.toString()).toBe("2026-11-29");
  for (let i = 0; i < 48; i++) {
    const date = Temporal.PlainDate.from("2026-01-01").add({ months: i });
    const day = date.with({ day: date.daysInMonth }).toString();
    const { from, to } = calendarRange({ day }, today);
    expect(Temporal.PlainDate.from(from).until(to).days).toBeLessThan(56);
    expect(Temporal.PlainDate.compare(from, date)).toBeLessThan(0);
    expect(Temporal.PlainDate.from(day).until(to).days).toBeGreaterThanOrEqual(
      6,
    );
  }
});

it("shows an overnight end and the traveller's day, suppressing matching clocks", () => {
  const trip = {
    startsAt: epoch("2026-12-23T07:35Z"),
    endsAt: epoch("2026-12-23T08:55Z"),
    timeZone: "America/Los_Angeles",
  };
  const label = calendarTime({ ...trip, deviceZone: "America/New_York" });
  expect(label.local.replaceAll("\u00a0", " ")).toBe(
    "11:35 PM – Wed 12:55 AM PT",
  );
  expect(label.visitor?.replaceAll("\u00a0", " ")).toBe("Wed 2:35–3:55 AM EST");
  const home = calendarTime({ ...trip, deviceZone: "America/Tijuana" });
  expect(home.visitor).toBe(null);
  expect(home.local.replaceAll("\u00a0", " ")).toBe("11:35 PM – Wed 12:55 AM");
});

it("says a full hour with its minutes", () => {
  expect(
    calendarTime({
      startsAt: epoch("2026-12-23T20:00Z"),
      timeZone: "America/Los_Angeles",
      deviceZone: "America/Los_Angeles",
    }).local.replaceAll("\u00a0", " "),
  ).toBe("12:00 PM");
});

it("distinguishes both occurrences of a repeated hour even for a traveller starting at the same offset", () => {
  const label = calendarTime({
    startsAt: epoch("2026-11-01T08:15Z"),
    endsAt: epoch("2026-11-01T09:15Z"),
    timeZone: "America/Los_Angeles",
    deviceZone: "America/Phoenix",
  });
  expect(label.local.replaceAll("\u00a0", " ")).toBe(
    "1:15 AM PDT – 1:15 AM PST",
  );
  expect(label.visitor?.replaceAll("\u00a0", " ")).toBe("Sun 1:15–2:15 AM MST");
});

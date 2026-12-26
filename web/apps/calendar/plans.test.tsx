import { Temporal } from "@js-temporal/polyfill";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Stack } from "../../../packages/ui/src";
import {
  awayZone,
  calendarRange,
  clockFrom,
  startAndEnd,
  untilWords,
} from "./dates";
import { dayBlocks } from "./day";
import { filterWords } from "./filters";
import { addsIce } from "./kinds";
import type { CalendarItem } from "./model";
import { type Choices, calendarRows, clearedFrom, waiting } from "./selection";
import {
  dayStep,
  linkedGameWords,
  openDepth,
  openFields,
  openMark,
} from "./words";

const zone = "America/Los_Angeles";
const at = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds / 1000;
const now = at("2026-12-22T18:00Z");
const range = calendarRange({}, "2026-12-22");
const game = (
  key: string,
  extra: Partial<CalendarItem> = {},
): CalendarItem => ({
  key,
  kind: "game",
  startsAt: at("2026-12-24T03:00Z"),
  look: { name: key, sign: <i />, paint: "steel" },
  body: null,
  ...extra,
});
const choices = (items: CalendarItem[]): Choices => ({
  teams: [],
  items,
  ice: { types: [], regions: [], arenas: [], items: [] },
});
const all = { mode: "all" as const, types: [], rinks: [], teams: [] };
const asks = { ...all, mode: "asks" as const };

it("counts what waits for an answer from the soonest", () => {
  const items = [
    game("late", { asks: true, startsAt: now + 900_000 }),
    game("said"),
    game("soon", { asks: true, startsAt: now + 100 }),
    game("gone", { asks: true, startsAt: now - 100 }),
  ];
  expect(waiting(items, now).map(({ key }) => key)).toEqual(["soon", "late"]);
});

it("takes only a newly lit kind of ice as added", () => {
  const lit = ["game", "practice", "drop-in", "stick-puck"] as const;
  expect(addsIce([...lit], ["practice", "drop-in", "stick-puck"])).toBe(false);
  expect(addsIce(["game"], ["game", "drop-in"])).toBe(true);
});

it("puts a plan under the day where it is, with its zone there", () => {
  // 11:30 PM in Los Angeles is 12:30 AM the next day in Denver.
  const away = game("away", {
    startsAt: at("2026-12-24T07:30Z"),
    timeZone: "America/Denver",
  });
  const { visible } = calendarRows(choices([away]), range, all, zone, now);
  expect(visible.map(({ day }) => day)).toEqual(["2026-12-24"]);
  expect(awayZone(away.startsAt, "America/Denver", zone)).toBe("MT");
  expect(awayZone(away.startsAt, "America/Tijuana", zone)).toBeNull();
  const html = renderToStaticMarkup(
    <Stack label="Days" open={null} onOpen={() => {}}>
      {dayBlocks(visible, zone, range.today, null)}
    </Stack>,
  );
  expect(html).toContain("12:30");
});

it("says when a plan ends, and the zone only to a reader in another", () => {
  const starts = at("2026-12-24T03:15Z");
  const soon = at("2026-12-24T04:30Z");
  expect(untilWords(starts, soon, zone, zone)).toBe("Until 8:30\u00a0PM");
  expect(untilWords(starts, soon, zone, "America/Denver")).toBe(
    "Until 8:30\u00a0PM PT",
  );
  expect(untilWords(starts, at("2026-12-24T08:20Z"), zone, zone)).toBe(
    "Until Thu 12:20\u00a0AM",
  );
});

it("says a plan from its start to its end, the start apart", () => {
  const evening = at("2026-12-24T02:30Z");
  expect(startAndEnd(evening, at("2026-12-24T03:30Z"), zone, zone)).toEqual({
    start: "6:30",
    rest: "to 7:30\u00a0PM",
  });
  // The start says which half of the day it is in once the end is in the other.
  expect(
    startAndEnd(
      at("2026-12-23T19:30Z"),
      at("2026-12-23T21:00Z"),
      zone,
      "America/Denver",
    ),
  ).toEqual({ start: "11:30", rest: "AM to 1:00\u00a0PM PT" });
});

it("names the game whose time changed", () => {
  const game = {
    opponent: "Ice Hogs",
    startsAt: 200,
    endsAt: 300,
    linkedStartsAt: 100,
  } as Parameters<typeof linkedGameWords>[1];
  const event = { startsAt: 0, endsAt: 50 };
  expect(linkedGameWords(event, game)).toBe("Ice Hogs, new time");
  expect(linkedGameWords(event, { ...game, kind: "practice" })).toBe(
    "Practice, new time",
  );
  expect(linkedGameWords(event, { ...game, linkedStartsAt: 200 })).toBe(
    "Before Ice Hogs",
  );
});

it("clears what is set and stays in the same list", () => {
  expect(clearedFrom({ ...all, types: ["team"] }, true).mode).toBe("all");
  expect(clearedFrom(asks, false).mode).toBe("mine");
});

it("moves one day in a month and a week in the agenda", () => {
  expect([dayStep("month"), dayStep("agenda")]).toEqual([1, 7]);
});

it("carries the open plan through a change of the address", () => {
  expect(openFields({ replyGame: "4", day: "x" })).toEqual({
    replyGame: "4",
    replyEvent: undefined,
    iceTime: undefined,
  });
});

it("goes back over what opening added, and no further", () => {
  const pushed = openMark({ __TSR_index: 2 }, "replyGame", false);
  expect(openDepth({ __TSR_index: 3, pageDetail: pushed })).toBe(1);
  const other = openMark(
    { __TSR_index: 3, pageDetail: pushed },
    "replyEvent",
    true,
  );
  expect(openDepth({ __TSR_index: 3, pageDetail: other })).toBe(1);
  // A plan opened from a direct address has nothing under it.
  expect(openMark({ __TSR_index: 0 }, "replyGame", true)).toBeUndefined();
  expect(openDepth({ __TSR_index: 0 })).toBe(0);
});

it("keeps the open plan among the replies after its answer", () => {
  const options = choices([game("game-1"), game("game-2")]);
  const keys = (keep?: string) =>
    calendarRows(options, range, asks, zone, now, keep).visible.map(
      ({ item }) => item.key,
    );
  expect(keys("game-1")).toEqual(["game-1"]);
  expect(keys()).toEqual([]);
});

it("says what the filter has set", () => {
  expect(filterWords({ ...all, types: ["team"] }, choices([]))).toBe(
    "All events, Games, Practices, Team events",
  );
});

it("names the weekday of a time on another day than the start", () => {
  const starts = at("2026-12-24T06:30Z");
  expect(clockFrom(starts, at("2026-12-24T07:30Z"), zone)).toMatch(
    /^11:30\sPM$/,
  );
  expect(clockFrom(starts, at("2026-12-24T08:20Z"), zone)).toMatch(
    /^Thu 12:20\sAM$/,
  );
});

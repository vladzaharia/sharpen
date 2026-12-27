/** When a special theme comes on by itself. Pure: the server's first page and
 * the client ask the same two questions of a date and two cookies. */
import { Temporal } from "@js-temporal/polyfill";
import { DEFAULT_TIMEZONE } from "../zones.ts";
import type { Edition } from "./editions.ts";
import type { Theme } from "./theme.ts";
import { themeFiles } from "./theme-files.ts";

type Window = {
  id: Edition;
  first: Temporal.PlainDate;
  last: Temporal.PlainDate;
};
export type Holiday = Window;

const day = (year: number, month: number, date: number) =>
  Temporal.PlainDate.from({ year, month, day: date });
/** The nth weekday of a month, Monday being 1. */
function nth(year: number, month: number, weekday: number, n: number) {
  const first = day(year, month, 1);
  return first.add({
    days: ((weekday - first.dayOfWeek + 7) % 7) + 7 * (n - 1),
  });
}

/** Easter by the Gregorian reckoning. */
function easter(year: number) {
  const golden = year % 19;
  const century = Math.floor(year / 100);
  const moon =
    (19 * golden +
      century -
      Math.floor(century / 4) -
      Math.floor((8 * century + 13) / 25) +
      15) %
    30;
  const late = Math.floor(moon / 28) * Math.floor(29 / (moon + 1));
  const full =
    moon - Math.floor(moon / 28) * (1 - late * Math.floor((21 - golden) / 11));
  const past =
    (year +
      Math.floor(year / 4) +
      full +
      2 -
      century +
      Math.floor(century / 4)) %
    7;
  return day(year, 3, 28).add({ days: full - past });
}

/** The public holidays on which a rink closes early or stays shut. */
export function publicHoliday(date: Temporal.PlainDate) {
  const { year } = date;
  return [
    day(year, 1, 1),
    easter(year),
    nth(year, 6, 1, 1).subtract({ days: 7 }),
    day(year, 7, 4),
    nth(year, 9, 1, 1),
    nth(year, 11, 4, 4),
    day(year, 12, 24),
    day(year, 12, 25),
    day(year, 12, 31),
  ].some((holiday) => holiday.equals(date));
}

/** Every window that starts in one year. */
export function windows(year: number): Window[] {
  const span = (
    id: Edition,
    first: Temporal.PlainDate,
    last: Temporal.PlainDate,
  ): Window => ({ id, first, last });
  const allStar = nth(year, 2, 5, 1);
  const october = nth(year, 10, 1, 2);
  const november = nth(year, 11, 4, 4);
  const halloween = day(year, 10, 31);
  return [
    span("winter-classic", day(year, 1, 3), day(year, 1, 16)),
    span("valentine", day(year, 1, 31), day(year, 2, 14)),
    span("all-star", allStar, allStar.add({ days: 2 })),
    span("kraken", day(year, 2, 15), day(year, 3, 2)),
    span("patrick", day(year, 3, 3), day(year, 3, 17)),
    span("cup", day(year, 5, 1), day(year, 5, 31)),
    span("pride", day(year, 6, 1), day(year, 6, 30)),
    span("canada", day(year, 7, 1), day(year, 7, 1)),
    span("fourth", day(year, 7, 2), day(year, 7, 4)),
    span("halloween", day(year, 10, 3), halloween),
    span("thanksgiving", october.subtract({ days: 2 }), october),
    span("thanksgiving", day(year, 11, 4), november),
    span("holidays", november.add({ days: 1 }), day(year, 12, 26)),
    span("new-year", day(year, 12, 27), day(year + 1, 1, 2)),
  ];
}

const days = ({ first, last }: Window) => first.until(last).days;

/** The windows a date is in, the shortest first: it goes over a longer one.
 * One whose theme has no files yet is not there: no half-dressed day. */
function running(date: Temporal.PlainDate) {
  return [...windows(date.year - 1), ...windows(date.year)]
    .filter(
      ({ id, first, last }) =>
        themeFiles.has(id) &&
        Temporal.PlainDate.compare(date, first) >= 0 &&
        Temporal.PlainDate.compare(date, last) <= 0,
    )
    .sort((a, b) => days(a) - days(b));
}

export function holidayOn(date: Temporal.PlainDate): Holiday | undefined {
  return running(date)[0];
}

/** The first day of an edition's first window from a date on. It is released
 * by then. */
export function nextFirstDay(id: Edition, from: Temporal.PlainDate) {
  return [...windows(from.year), ...windows(from.year + 1)].find(
    (window) =>
      window.id === id && Temporal.PlainDate.compare(window.first, from) >= 0,
  )?.first;
}

const SOON = 3;
/** The holidays that begin within three days: their files are fetched ahead. */
export function soon(date: Temporal.PlainDate) {
  const ahead = [...windows(date.year), ...windows(date.year + 1)].filter(
    ({ id, first }) => {
      const { days } = date.until(first);
      return themeFiles.has(id) && days > 0 && days <= SOON;
    },
  );
  return [...new Set(ahead.map(({ id }) => id))];
}

/* The cookie is `<id>.<first day as YYYYMMDD>.<what was said>`, one for each
 * window that still runs, and nothing about who holds it. A window is named by
 * its first day because Thanksgiving comes twice a year. */
export const holidayKey = ({ id, first }: Window) =>
  `${id}.${first.toString().replaceAll("-", "")}`;
/** `last`: the last day was said too. `skip`: a longer window was chosen over
 * this one, so that one is worn. `off`: the person's own theme is. */
type Said = "seen" | "off" | "last" | "skip";
function saidOf(window: Window, mark: string | null) {
  const prefix = `${holidayKey(window)}.`;
  const said = mark
    ?.split("~")
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
  return said === "seen" || said === "off" || said === "last" || said === "skip"
    ? said
    : undefined;
}

/** The window that is worn, unless the person turned it off. */
const shown = (date: Temporal.PlainDate, mark: string | null) =>
  running(date).find((window) => saidOf(window, mark) !== "skip");

/** The mark with one thing said about each window that runs. What was said of
 * one that ended yesterday or begins tomorrow is kept: the server and the
 * device may stand on two sides of midnight. */
function written(
  date: Temporal.PlainDate,
  mark: string | null,
  said: (window: Window, index: number) => Said | undefined,
) {
  const on = running(date);
  const runs = new Set(on.map(holidayKey));
  const beside = [-1, 1]
    .flatMap((days) => running(date.add({ days })))
    .filter((window) => !runs.has(holidayKey(window)));
  return [
    ...on.map((window, index) => [window, said(window, index)] as const),
    ...beside.map((window) => [window, saidOf(window, mark)] as const),
  ]
    .flatMap(([window, value]) =>
      value ? [`${holidayKey(window)}.${value}`] : [],
    )
    .join("~");
}

/** The mark once something is said about the holiday that is on. What was said
 * about the others is kept; windows that are over are dropped. */
export function marked(
  mark: string | null,
  date: Temporal.PlainDate,
  said: Said,
) {
  const on = shown(date, mark);
  return written(date, mark, (window) =>
    window.id === on?.id ? said : saidOf(window, mark),
  );
}

export type Worn = {
  theme: Theme;
  scheme: "light" | "dark";
  holiday?: Holiday;
  day?: "first" | "last";
  /** Say that the holiday is on, once. */
  tell: boolean;
};

export function worn({
  choice,
  mark,
  date,
}: {
  choice: Theme;
  mark: string | null;
  date: Temporal.PlainDate;
}): Worn {
  const scheme = choice === "team-light" ? "light" : "dark";
  const holiday = shown(date, mark);
  const said = holiday && saidOf(holiday, mark);
  if (!holiday || said === "off") return { theme: choice, scheme, tell: false };
  const edge = date.equals(holiday.first)
    ? "first"
    : date.equals(holiday.last)
      ? "last"
      : undefined;
  return {
    theme: holiday.id,
    scheme,
    holiday,
    ...(edge && { day: edge }),
    // Once when it comes, and once more on its last day.
    tell:
      choice !== holiday.id && (!said || (edge === "last" && said !== "last")),
  };
}

/** What a choice keeps. During a holiday the theme of any window that runs puts
 * it on and leaves the standing theme alone; any other theme turns it off. */
export function chosen({
  theme,
  mark,
  date,
}: {
  theme: Theme;
  mark: string | null;
  date: Temporal.PlainDate;
}): { theme?: Theme; mark?: string } {
  const windows = running(date);
  if (!windows.length) return { theme };
  const at = windows.findIndex(({ id }) => id === theme);
  if (at < 0) return { theme, mark: marked(mark, date, "off") };
  return {
    mark: written(date, mark, (window, index) => {
      if (index < at) return "skip";
      if (index > at) return saidOf(window, mark);
      return date.equals(window.last) ? "last" : "seen";
    }),
  };
}

/** The day a page was drawn for. The server reads the network's time zone and
 * this the device's; its word stands, so that a page just drawn stays as it is. */
export function drawnDay({
  device,
  choice,
  mark,
  theme,
  day: edge,
}: {
  device: Temporal.PlainDate;
  choice: Theme;
  mark: string | null;
  theme?: string;
  day?: string;
}) {
  return (
    [0, -1, 1]
      .map((days) => device.add({ days }))
      .find((date) => {
        const dress = worn({ choice, mark, date });
        return dress.theme === theme && dress.day === edge;
      }) ?? device
  );
}

/** Today where the person is, and in the product's zone when nobody knows. */
export function today(timeZone: string | undefined, now: number) {
  const instant = Temporal.Instant.fromEpochMilliseconds(now);
  try {
    return instant
      .toZonedDateTimeISO(timeZone ?? DEFAULT_TIMEZONE)
      .toPlainDate();
  } catch {
    return instant.toZonedDateTimeISO(DEFAULT_TIMEZONE).toPlainDate();
  }
}

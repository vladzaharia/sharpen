import { Temporal } from "@js-temporal/polyfill";
import { DEFAULT_TIMEZONE } from "../zones.ts";
import { nextFirstDay } from "./holidays.ts";

/** First event dates, not annual windows: those are in holidays.ts. Released
 * art stays in the collection. The Stanley Cup date commemorates its March 18, 1892 origin. */
export const EDITIONS = {
  pride: {
    label: "Pride",
    name: "Pride",
    date: null,
    primary: "#ff87ad",
    background: "#0e142c",
    ink: "#fffaff",
    accent: "#ff405c",
  },
  holidays: {
    label: "Holidays",
    name: "Holidays",
    date: "2026-12-25",
    primary: "#ffe07a",
    background: "#07463a",
    ink: "#f3f7f8",
    accent: "#ef3e4f",
  },
  "winter-classic": {
    label: "Winter Classic",
    name: "WinterClassic",
    date: "2026-12-31",
    primary: "#ffc58f",
    background: "#3b5268",
    ink: "#f8fbfc",
    accent: "#a9c8e2",
  },
  "new-year": {
    label: "New Year’s",
    name: "NewYear",
    date: "2027-01-01",
    primary: "#ffcc00",
    background: "#0b0a08",
    ink: "#ffcc00",
    accent: "#fff0a6",
  },
  "all-star": {
    label: "All-Star Weekend",
    name: "AllStar",
    date: "2027-02-05",
    primary: "#b7b8ff",
    background: "#2b1fd1",
    ink: "#f7f8ff",
    accent: "#f7f8ff",
  },
  valentine: {
    label: "Valentine’s Day",
    name: "Valentine",
    date: "2027-02-14",
    primary: "#ff9ab4",
    background: "#7a0c38",
    ink: "#fff1ee",
    accent: "#ffd9e0",
  },
  kraken: {
    label: "Kraken Day",
    name: "Kraken",
    date: "2027-03-02",
    primary: "#9fd8e2",
    background: "#022b3a",
    ink: "#f1fdfb",
    accent: "#d6f4f3",
  },
  patrick: {
    label: "St. Patrick’s Day",
    name: "Patrick",
    date: "2027-03-17",
    primary: "#dff25c",
    background: "#235200",
    ink: "#f7ffe2",
    accent: "#93c414",
  },
  cup: {
    label: "Stanley Cup",
    name: "Cup",
    date: "2027-03-18",
    primary: "#dce3e8",
    background: "#1b242b",
    ink: "#ffffff",
    accent: "#a9b5bf",
  },
  canada: {
    label: "Canada Day",
    name: "Canada",
    date: "2027-07-01",
    primary: "#ffffff",
    background: "#2b2d30",
    ink: "#ffffff",
    accent: "#dfe1e3",
  },
  fourth: {
    label: "Fourth of July",
    name: "Fourth",
    date: "2027-07-04",
    primary: "#7db4ff",
    background: "#04205a",
    ink: "#ffffff",
    accent: "#f4f8ff",
  },
  halloween: {
    label: "Halloween",
    name: "Halloween",
    date: "2027-10-31",
    primary: "#ff8a1f",
    background: "#21143a",
    ink: "#f4eefc",
    accent: "#ff8a1f",
  },
  thanksgiving: {
    label: "Thanksgiving",
    name: "Thanksgiving",
    date: "2027-11-25",
    primary: "#ffa63d",
    background: "#54280a",
    ink: "#fff0cf",
    accent: "#f3b750",
  },
} as const;
export type Edition = keyof typeof EDITIONS;
export const editionNames = Object.keys(EDITIONS) as Edition[];
export function isEdition(value: string): value is Edition {
  return Object.hasOwn(EDITIONS, value);
}

export const rainbow = [
  "#ff455b",
  "#ff9423",
  "#ffe033",
  "#31e278",
  "#46a0ff",
  "#bc81ff",
] as const;
const stripes = rainbow
  .map((fill, i) => `<rect x="${i}" width="1" height="1" fill="${fill}"/>`)
  .join("");
export const prideStripe = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 6 1" preserveAspectRatio="none" shape-rendering="crispEdges">${stripes}</svg>`)}`;

// Subtract calendar days before converting midnight. A spring time change
// between release and the event is not fourteen 24-hour days.
const dates = new Map(
  editionNames.map((id) => {
    const date = EDITIONS[id].date;
    const midnight = (day: Temporal.PlainDate) =>
      day
        .toPlainDateTime()
        .toZonedDateTime(DEFAULT_TIMEZONE, { disambiguation: "reject" })
        .epochMilliseconds;
    const event = date ? Temporal.PlainDate.from(date) : null;
    if (!event) return [id, null] as const;
    // Released two weeks ahead, or before the day it is first worn.
    const early = event.subtract({ days: 14 });
    // A day before the first one: east of here it comes sooner.
    const worn =
      nextFirstDay(id, event.subtract({ days: 60 }))?.subtract({ days: 1 }) ??
      early;
    return [
      id,
      {
        unlock: midnight(
          Temporal.PlainDate.compare(worn, early) < 0 ? worn : early,
        ),
        end: midnight(event.add({ days: 1 })),
      },
    ] as const;
  }),
);
export function unlockAt(id: Edition) {
  return dates.get(id)?.unlock ?? 0;
}
export function editionAvailable(id: Edition, now = Date.now()) {
  return !EDITIONS[id].date || now >= unlockAt(id);
}
export function availableEditions(now = Date.now()) {
  return editionNames.filter((id) => editionAvailable(id, now));
}
export function nextUnlock(now: number) {
  return editionNames
    .map(unlockAt)
    .filter((at) => at > now)
    .sort((a, b) => a - b)[0];
}
/** Announce the newest release through its event day. The whole collection
 * stays available even after its announcements have stopped. */
export function newEdition(last: number | null, now = Date.now()) {
  const latest = availableEditions(now)
    .filter((id) => unlockAt(id) > 0)
    .sort((a, b) => unlockAt(b) - unlockAt(a))[0];
  if (!latest) return;
  const date = dates.get(latest);
  if (date && now < date.end && (last === null || date.unlock > last))
    return latest;
}

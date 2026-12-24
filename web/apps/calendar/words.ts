import { Temporal } from "@js-temporal/polyfill";
import { OPPONENT_FALLBACK } from "../../../src/copy";
import type { TeamEvent } from "../../../src/team/events";
import type { CalendarItem, CalendarRange } from "./model";

const date = (day: string) => Temporal.PlainDate.from(day);
const short = (day: Temporal.PlainDate) =>
  day.toLocaleString("en-US", { month: "short", day: "numeric" });

/** The days of the agenda that starts on `day`: "Dec 10 to 16", "Dec 28 to Jan 3". */
export function weekWords(day: string) {
  const from = date(day);
  const to = from.add({ days: 6 });
  return `${short(from)} to ${from.month === to.month ? to.day : short(to)}`;
}

/** The name over the calendar. This week and a month are named by the month. */
export function rangeWords({ day, today, view }: CalendarRange) {
  if (view === "agenda" && day !== today) return weekWords(day);
  const at = date(day);
  return at.toLocaleString("en-US", {
    month: "long",
    ...(at.year !== date(today).year && { year: "numeric" }),
  });
}

/** "Dec 13". */
export const dayWords = (day: string) => short(date(day));

/** The two halves of a line's date: "Wed" and 23. */
export function dayParts(day: string) {
  const at = date(day);
  return {
    weekday: at.toLocaleString("en-US", { weekday: "short" }),
    number: at.day,
  };
}

export function countWords(count: number, one: string, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/** The parts of an address that say which plan is open, one for each kind. */
export const OPEN_FIELDS = {
  game: "replyGame",
  event: "replyEvent",
  ice: "iceTime",
} as const;
type OpenKind = keyof typeof OPEN_FIELDS;

/** `game-12` is the game 12. A plan without a page of its own has no address. */
export function openAddress(key: string) {
  const at = key.indexOf("-");
  const kind = key.slice(0, at);
  return kind in OPEN_FIELDS
    ? { field: OPEN_FIELDS[kind as OpenKind], id: key.slice(at + 1) }
    : null;
}

export function openKey(search: Record<string, unknown>) {
  for (const [kind, field] of Object.entries(OPEN_FIELDS))
    if (typeof search[field] === "string") return `${kind}-${search[field]}`;
  return null;
}

/** Which of a day's things leads it: the first one that still stands. */
export function dayLeader(items: CalendarItem[]) {
  return items.find(({ look }) => !look.off) ?? items[0];
}

/** "8 in, 2 maybe, 1 out", without the ones that nobody said. */
export function eventCountsWords(counts: TeamEvent["counts"]) {
  if (!counts) return null;
  const parts = [
    counts.in && `${counts.in} in`,
    counts.maybe && `${counts.maybe} maybe`,
    counts.out && `${counts.out} out`,
  ];
  return parts.filter(Boolean).join(", ") || null;
}

/** An event keeps its own time and place when the game it belongs to moves. */
export function linkedGameWords(
  { startsAt, endsAt }: { startsAt: number; endsAt: number },
  game: NonNullable<TeamEvent["game"]>,
) {
  const when =
    startsAt >= game.endsAt
      ? "After"
      : endsAt <= game.startsAt
        ? "Before"
        : "With";
  const what =
    game.kind === "practice" ? "practice" : game.opponent || OPPONENT_FALLBACK;
  const now =
    game.status === "cancelled"
      ? " · Cancelled"
      : game.status === "postponed"
        ? " · Postponed"
        : "";
  if (!now && game.startsAt !== game.linkedStartsAt)
    return `${what === "practice" ? "Practice" : what}, new time`;
  return `${when} ${what}${now}`;
}

/** The one day listed, once something of `day` is opened: a plan of another day lists the whole week. */
export const dayKept = (only: string, day?: string) =>
  only === day ? only : "";

/** "Tomorrow, you’re in": the small line over the time of a plan. */
export const dayAnd = (day: string, said?: string | null) =>
  said ? `${day}, ${said.charAt(0).toLowerCase()}${said.slice(1)}` : day;

/** The time of a plan where its reader is, when that is another time than there. */
export function hereTime(startsAt: number, zone: string, reader: string) {
  const at = Temporal.Instant.fromEpochMilliseconds(startsAt * 1000);
  if (
    at.toZonedDateTimeISO(zone).offset === at.toZonedDateTimeISO(reader).offset
  )
    return null;
  return at.toLocaleString("en-US", {
    timeZone: reader,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "shortGeneric",
  });
}

/** The plan an address has open, to carry through a change of the address. */
export const openFields = (search: Record<string, unknown>) =>
  Object.fromEntries(
    Object.values(OPEN_FIELDS).map((field) => [
      field,
      search[field] as string | undefined,
    ]),
  );

type Entry = {
  __TSR_index: number;
  pageDetail?: {
    field: string;
    from?: string;
    depth: number;
    index: number;
  };
};

/** How many entries back stand the days that this plan was opened over. */
export const openDepth = ({ pageDetail, __TSR_index }: Entry) =>
  pageDetail && pageDetail.index === __TSR_index
    ? Math.min(pageDetail.depth, __TSR_index)
    : 0;

/** The mark of the entry that shows a plan, as `usePageDetail` reads it. Opening
 * adds an entry; another plan takes the place of the open one. */
export function openMark(entry: Entry, field: string, replace: boolean) {
  const depth = replace ? openDepth(entry) : 1;
  return depth
    ? {
        field,
        depth,
        index: entry.__TSR_index + (replace ? 0 : 1),
        inList: true,
      }
    : undefined;
}

/** How far a swipe or an arrow moves: a week of days, or the month's one day. */
export const dayStep = (view: "agenda" | "month") => (view === "month" ? 1 : 7);

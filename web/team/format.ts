import { DEFAULT_TIMEZONE } from "../../src/zones";

const cache = new Map<string, Intl.DateTimeFormat>();
function parts(seconds: number, timeZone: string) {
  let format = cache.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    cache.set(timeZone, format);
  }
  return Object.fromEntries(
    format.formatToParts(seconds * 1000).map((part) => [part.type, part.value]),
  ) as Record<string, string>;
}

/** "Sat Dec 12" */
export function dayLabel(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const p = parts(seconds, timeZone);
  return `${p.weekday} ${p.month} ${p.day}`;
}

/** "19:15" */
export function clock(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const p = parts(seconds, timeZone);
  return `${p.hour}:${p.minute}`;
}

/** "Mon Dec 7, 19:15" */
export function stamp(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  return `${dayLabel(seconds, timeZone)}, ${clock(seconds, timeZone)}`;
}

/** "September 2026" */
export function monthLabel(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const p = parts(seconds, timeZone);
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "long",
  }).format(seconds * 1000);
  return `${month} ${p.year}`;
}

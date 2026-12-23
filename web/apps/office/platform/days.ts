import { DEFAULT_TIMEZONE } from "../../../../src/zones";

const dayFormat = (year?: "numeric") =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
    year,
  });
const full = dayFormat("numeric");
const short = dayFormat();
/** "Today", then the date; the year only when it is not this one. */
export const day = (at: number) => {
  if (full.format(at) === full.format(Date.now())) return "Today";
  const sameYear =
    full.format(at).slice(-4) === full.format(Date.now()).slice(-4);
  return (sameYear ? short : full).format(at).replace(",", "");
};
export const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: DEFAULT_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
});
/** The time alone today, else the day. */
export const lately = (at: number) =>
  day(at) === "Today" ? clock.format(at) : day(at);

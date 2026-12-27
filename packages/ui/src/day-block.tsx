import type { Ref } from "react";
/** Weekday over date. `today` lights the date. A date with its month, "Jan 7", is smaller. */
export function DayBlock({
  ref,
  weekday,
  date,
  today,
}: {
  ref?: Ref<HTMLSpanElement>;
  weekday: string;
  date: string | number;
  today?: boolean;
}) {
  return (
    <span
      ref={ref}
      className={today ? "nr-day nr-day--today" : "nr-day"}
      data-month={typeof date === "string" || undefined}
      aria-current={today ? "date" : undefined}
    >
      {weekday} <b>{date}</b>
    </span>
  );
}

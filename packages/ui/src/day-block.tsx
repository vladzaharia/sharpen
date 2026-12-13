import type { Ref } from "react";
/** Weekday over date. `today` lights the date. */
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
      aria-current={today ? "date" : undefined}
    >
      {weekday} <b>{date}</b>
    </span>
  );
}

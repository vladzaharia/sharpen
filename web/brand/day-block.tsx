import "./css/data.css";

/** Weekday over date. `today` lights the date. */
export function DayBlock({
  weekday,
  date,
  today,
}: {
  weekday: string;
  date: string | number;
  today?: boolean;
}) {
  return (
    <span
      className={today ? "nr-day nr-day--today" : "nr-day"}
      aria-current={today ? "date" : undefined}
    >
      {weekday}
      <b>{date}</b>
    </span>
  );
}

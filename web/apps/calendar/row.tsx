import { createContext } from "react";
import { dayLabel } from "../../../src/core/game-clock";
import { type CalendarTimeProps, calendarTime } from "./dates";

/** Whether this is the open skate that the tour of public ice speaks about. */
export const IceGuide = createContext(false);

export function CalendarTime({
  visitorOnly,
  showDate,
  className,
  ...clock
}: CalendarTimeProps & {
  visitorOnly?: boolean;
  showDate?: boolean;
  className?: string;
}) {
  const { local, visitor } = calendarTime(clock);
  if (visitorOnly && !visitor) return null;
  return (
    <span className={className}>
      {!visitorOnly && (
        <span className="calendar-time">
          {showDate &&
            `${dayLabel(clock.startsAt, Date.now() / 1000, clock.timeZone)} · `}
          {local}
        </span>
      )}
      {visitor && <span className="calendar-visitor">{visitor}</span>}
    </span>
  );
}

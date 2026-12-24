import { Temporal } from "@js-temporal/polyfill";
import { createContext, type ReactNode, useContext } from "react";
import { wearOf } from "../../../packages/ui/src/wear";
import { dayLabel, gameDateTime } from "../../../src/core/game-clock";
import { Crest, type CrestTeam, DayBlock } from "../../brand";
import {
  type CalendarTimeProps,
  calendarDay,
  calendarTime,
  weekday,
} from "./dates";

/** Calendar groups by the club date. Elsewhere a row has the event's own date. */
export const CalendarEntry = createContext<{
  key: string;
  day: string;
  today: string;
} | null>(null);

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

type RowProps = CalendarTimeProps & {
  /** The id of the game, for a row outside the calendar. */
  item?: string;
  title: ReactNode;
  team?: string | null;
  marker?: CrestTeam | null;
  place?: ReactNode;
  /** A venue control is a sibling of the row's main link or button. */
  placeAction?: ReactNode;
  link?: (contents: ReactNode) => ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  /** What waits on me, or is on: the bar down the right edge. */
  bar?: string;
  now?: number;
};

/** The crest stays with the name. Answers, game links and supplementary
 * controls are siblings so the same row can also appear in Game details. */
export function CalendarRow({
  item,
  title,
  team,
  marker,
  place,
  placeAction,
  link,
  action,
  footer,
  children,
  bar,
  now,
  ...clock
}: RowProps) {
  const entry = useContext(CalendarEntry);
  const worn = item ?? entry?.key;
  const start = gameDateTime(clock.startsAt, clock.timeZone).toPlainDate();
  const date = entry ? Temporal.PlainDate.from(entry.day) : start;
  const today =
    entry?.today ??
    (now == null ? undefined : calendarDay(now, clock.timeZone));
  const { local, visitor } = calendarTime(clock);
  const body = (
    <span className="calendar-summary">
      <span className="calendar-names">
        <strong>
          {title}
          {marker?.logoUrl && <Crest team={marker} size={22} decorative />}
        </strong>
        {team && <span className="calendar-team"> · {team}</span>}
      </span>
      {link && (
        <span className="sr-only">
          {date.toLocaleString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
          })}
        </span>
      )}
      <span className="calendar-time">
        {!start.equals(date) && `${weekday(start)} `}
        {local}
      </span>
      {!placeAction && place && <span className="calendar-place">{place}</span>}
      {visitor && <span className="calendar-visitor">{visitor}</span>}
    </span>
  );
  return (
    <li
      className="calendar-row"
      data-bar={bar}
      data-calendar-key={entry?.key}
      data-wear={worn && wearOf(worn)}
    >
      <time dateTime={date.toString()}>
        <DayBlock
          weekday={weekday(date)}
          date={date.day}
          today={date.toString() === today}
        />
      </time>
      <div className="calendar-body">
        {link ? <div className="calendar-link">{link(body)}</div> : body}
        {placeAction && <div className="calendar-place">{placeAction}</div>}
        {children}
      </div>
      {action && <div className="calendar-action">{action}</div>}
      {footer}
    </li>
  );
}

import type { ReactElement, ReactNode } from "react";
import { WasNow } from "../../../packages/ui/src";
import { clock } from "../../../src/core/game-clock";
import { addCalendarDays } from "../../../src/recurrence";
import { ListRow, RowList } from "../../list";
import { calendarDay } from "../calendar/dates";

export type LaneItem = {
  id: string;
  /** Seconds. */
  at: number;
  name: string;
  /** The opponent's crest. */
  mark?: ReactElement;
  under?: string;
  /** The line under says what the game lacks. */
  short?: boolean;
  /** The time that waits for an answer. */
  moved?: number;
  open: ReactElement<{ className?: string }>;
};
export type Lane = {
  id: string;
  name: string;
  mark: ReactElement;
  items: LaneItem[];
};

const part = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC",
  });
const weekday = (date: string) => part(date, { weekday: "short" });
const dayNumber = (date: string) => part(date, { day: "numeric" });
/** "Sun 20": the day of a time, on the server's clock. */
export const dayName = (at: number, zone: string) => {
  const day = calendarDay(at, zone);
  return `${weekday(day)} ${dayNumber(day)}`;
};

export const weekDays = (today: string) =>
  Array.from({ length: 7 }, (_, n) => addCalendarDays(today, n));

/** How far through the day's ice, from six in the morning to midnight. */
export function throughDay(seconds: number, zone: string) {
  const [hours = 0, minutes = 0] = new Date(seconds * 1000)
    .toLocaleTimeString("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
    })
    .split(":")
    .map(Number);
  return Math.min(1, Math.max(0, (hours + minutes / 60 - 6) / 18));
}

const Time = ({ item, zone }: { item: LaneItem; zone: string }): ReactNode =>
  item.moved == null ? (
    clock(item.at, zone)
  ) : (
    <WasNow was={clock(item.at, zone)} now={clock(item.moved, zone)} />
  );

/** Seven days from today, a lane for each team and one for sharpening. */
export function Lanes({
  lanes,
  today,
  now,
  zone,
}: {
  lanes: Lane[];
  today: string;
  now: number;
  zone: string;
}) {
  const days = weekDays(today);
  const rows = lanes
    .flatMap((lane) => lane.items.map((item) => ({ lane, item })))
    .sort((a, b) => a.item.at - b.item.at);
  return (
    <div className="office-week__lanes">
      <div className="office-week__lanes-grid">
        <div className="office-week__lanes-axis" aria-hidden="true">
          {days.map((day) => (
            <span key={day} data-today={day === today || undefined}>
              {weekday(day)} <b>{dayNumber(day)}</b>
            </span>
          ))}
        </div>
        <ul className="office-week__lanes-body">
          {lanes.map((lane) => (
            <li className="office-week__lane" key={lane.id}>
              <strong className="office-week__lane-name">
                {lane.mark}
                <span>{lane.name}</span>
              </strong>
              {days.map((day) => (
                <div className="office-week__lane-day" key={day}>
                  {lane.items
                    .filter((item) => calendarDay(item.at, zone) === day)
                    .map((item) => (
                      <item.open.type
                        {...(item.open.props as object)}
                        key={item.id}
                        className="office-week__lane-item"
                        data-moved={item.moved != null || undefined}
                        style={{ "--through": throughDay(item.at, zone) }}
                      >
                        <span className="sr-only">
                          {weekday(day)} {dayNumber(day)}
                        </span>
                        <b className="office-week__lane-at">
                          <Time item={item} zone={zone} />
                        </b>
                        <span className="office-week__lane-who">
                          {item.mark}
                          <span>{item.name}</span>
                        </span>
                        {item.under && (
                          <small data-short={item.short || undefined}>
                            {item.under}
                          </small>
                        )}
                      </item.open.type>
                    ))}
                </div>
              ))}
            </li>
          ))}
        </ul>
        <div
          className="office-week__lanes-now"
          aria-hidden="true"
          style={{ "--through": throughDay(now, zone) } as React.CSSProperties}
        >
          <span className="office-week__lanes-chip">{clock(now, zone)}</span>
        </div>
      </div>
      <div className="office-week__lanes-rows">
        <RowList label="This week" cells={{ lead: true, fact: true }}>
          {rows.map(({ lane, item }) => {
            const day = calendarDay(item.at, zone);
            return (
              <ListRow
                key={`${lane.id} ${item.id}`}
                lead={
                  <span className="office-week__row-lead">
                    <span
                      className="office-week__row-day"
                      data-today={day === today || undefined}
                    >
                      <b>{dayNumber(day)}</b> <small>{weekday(day)}</small>
                    </span>
                    <span className="office-week__row-mark" aria-hidden="true">
                      {item.mark ?? lane.mark}
                    </span>
                  </span>
                }
                name={item.name}
                meta={
                  item.name === lane.name && !item.under ? undefined : (
                    <>
                      {item.name !== lane.name &&
                        `${lane.name}${item.under ? ", " : ""}`}
                      <span data-short={item.short || undefined}>
                        {item.under}
                      </span>
                    </>
                  )
                }
                fact={
                  <b className="office-week__row-time">
                    <Time item={item} zone={zone} />
                  </b>
                }
                open={item.open}
              />
            );
          })}
        </RowList>
      </div>
    </div>
  );
}

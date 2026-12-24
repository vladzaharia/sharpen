import type { ReactElement, ReactNode } from "react";
import { cloneElement } from "react";
import { gameDateTime } from "../../../src/core/game-clock";
import { Crest, type CrestTeam } from "../../brand";
import { CalendarRow } from "../calendar/row";

export type AheadRowProps = {
  startsAt: number;
  timeZone: string;
  title: ReactNode;
  marker?: CrestTeam | null;
  place?: ReactNode;
  /** One thing about me: what waits, or my answer. */
  line?: ReactNode;
  bar?: string | null | false;
  /** An empty link to what the row opens. */
  open: ReactElement<{ children?: ReactNode }>;
};

/** A game or a date ahead, as the calendar's row, narrow. The crest leads the
 * name on every row that has an opponent, with a logo or without. A day in
 * another month says the month, which the day block leaves out. */
export function AheadRow({
  line,
  bar,
  open,
  now,
  title,
  marker,
  ...row
}: AheadRowProps & { now: number }) {
  const day = gameDateTime(row.startsAt, row.timeZone);
  const today = gameDateTime(now, row.timeZone);
  return (
    <CalendarRow
      {...row}
      title={
        marker ? (
          <>
            <span className="player-ahead-sign">
              <Crest team={marker} size={22} decorative />
            </span>
            {title}
          </>
        ) : (
          title
        )
      }
      now={now}
      bar={bar || undefined}
      link={(contents) => cloneElement(open, undefined, contents)}
    >
      {(day.month !== today.month || day.year !== today.year) && (
        <span className="calendar-line">
          {day.toPlainDate().toLocaleString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
          })}
        </span>
      )}
      {line && <span className="calendar-line">{line}</span>}
    </CalendarRow>
  );
}

export function AheadList({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <ul className="calendar-list calendar-list--press" aria-label={label}>
      {children}
    </ul>
  );
}

import type { ReactElement, ReactNode } from "react";
import { cloneElement } from "react";
import type { CrestTeam } from "../../../packages/ui/src";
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

/** A game or a date ahead, as the calendar's row, narrow. */
export function AheadRow({
  line,
  bar,
  open,
  now,
  ...row
}: AheadRowProps & { now: number }) {
  return (
    <CalendarRow
      {...row}
      now={now}
      bar={bar || undefined}
      link={(contents) => cloneElement(open, undefined, contents)}
    >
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

import type { ReactElement, ReactNode } from "react";
import { RowList } from "../../../packages/ui/src";
import { Crest, type CrestTeam } from "../../brand";
import { calendarDay } from "../calendar/dates";
import { DayRow } from "../calendar/day-row";
import { Cone } from "../calendar/signs";

export type AheadRowProps = {
  /** The id of the game or date. */
  item: string;
  startsAt: number;
  timeZone: string;
  title: ReactNode;
  marker?: CrestTeam | null;
  /** What the calendar draws for it, where no team stands for it. */
  sign?: ReactNode;
  place?: ReactNode;
  /** One thing about me: what waits, or my answer. */
  line?: ReactNode;
  bar?: string | null | false;
  /** An empty link to what the row opens. */
  open: ReactElement<{ children?: ReactNode }>;
};

/** A game or a date ahead, as the calendar's short rows read. */
export function AheadRow({
  bar,
  now,
  title,
  marker,
  sign,
  timeZone,
  ...row
}: AheadRowProps & { now: number }) {
  return (
    <DayRow
      {...row}
      name={title}
      sign={
        marker ? (
          <Crest team={marker} size={32} decorative />
        ) : (
          (sign ?? <Cone size={32} />)
        )
      }
      bar={bar || undefined}
      zone={timeZone}
      on={calendarDay(now, timeZone)}
    />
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
    <RowList label={label} cells={{ lead: true, fact: true }}>
      {children}
    </RowList>
  );
}

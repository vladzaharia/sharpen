import type { ComponentProps, ReactNode } from "react";
import { DayBlock, ListRow } from "../../../packages/ui/src";
import { weekdayOf } from "../../../src/core/game-clock";
import { clock } from "../player/shared";
import { awayZone, calendarDay } from "./dates";
import { dayNumberOn } from "./words";

/** What is on a day, small: the day, the sign or the crest, its name, the place, one line
 * about me, and when. For a `RowList` with a lead and a fact. */
export function DayRow({
  item,
  sign,
  name,
  place,
  line,
  bar,
  startsAt,
  zone,
  on,
  open,
}: {
  item: string;
  sign: ReactNode;
  name: ReactNode;
  place?: ReactNode;
  line?: ReactNode;
  /** What waits on me, or is on. */
  bar?: string;
  startsAt: number;
  zone: string;
  /** A day of the month the page is on. */
  on: string;
  open: ComponentProps<typeof ListRow>["open"];
}) {
  const day = calendarDay(startsAt, zone);
  const away = awayZone(startsAt, zone);
  return (
    <ListRow
      item={item}
      data-bar={bar}
      lead={
        <span className="nr-day-lead">
          <DayBlock weekday={weekdayOf(day)} date={dayNumberOn(day, on)} />
          {sign}
        </span>
      }
      name={name}
      meta={
        place && line ? (
          <>
            {place}
            <br />
            {line}
          </>
        ) : (
          place || line
        )
      }
      fact={
        <>
          {clock(startsAt, zone)}
          {away && ` ${away}`}
        </>
      }
      open={open}
    />
  );
}

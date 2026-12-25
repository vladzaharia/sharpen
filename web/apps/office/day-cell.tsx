import { clock } from "../../team/format";
import css from "./day-cell.css?url";
import { dayOf } from "./games-list";

export const dayCellCss = css;

/** "Mon Jan 7", the year below when it is another one; where it was before, struck through. */
export function DayCell({
  at,
  was = null,
  now,
  zone,
}: {
  at: number;
  was?: number | null;
  now: number;
  zone: string;
}) {
  /** `said` is a year that already stands below. */
  const words = (seconds: number, said?: number) => {
    const { words, year } = dayOf(seconds, now, zone);
    return (
      <>
        <b>{words}</b> {year && year !== said && <small>{year}</small>}
      </>
    );
  };
  const moved =
    was !== null && dayOf(was, now, zone).date !== dayOf(at, now, zone).date;
  return (
    <span className="office-day-cell" data-moved={moved || undefined}>
      {moved && (
        <s>
          <span className="sr-only">Moved from </span>
          {words(was, dayOf(at, now, zone).year)}
        </s>
      )}
      <span>{words(at)}</span>
    </span>
  );
}

/** The time beside the day, its earlier one struck through above it. */
export function TimeCell({
  at,
  was = null,
  zone,
}: {
  at: number;
  was?: number | null;
  zone: string;
}) {
  const moved = was !== null && clock(was, zone) !== clock(at, zone);
  return (
    <span className="office-day-cell" data-moved={moved || undefined}>
      {moved && (
        <s>
          <span className="sr-only">Moved from </span>
          <b>{clock(was, zone)}</b>
        </s>
      )}
      <span>
        <b>{clock(at, zone)}</b>
      </span>
    </span>
  );
}

import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useRef,
} from "react";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import {
  across,
  dayFits,
  FIRST,
  type HoursEnd,
  hourWord,
  type IceHours,
  keyHour,
  LAST,
  moveEnd,
} from "./ice-board";

/** Something on a day of the board, in hours after its midnight. */
export type Mark = {
  key: string;
  label: string;
  sign: ReactNode;
  from: number;
  to: number;
  /** A skate: when it is on the ice, within the way there and back. */
  skate?: { paint: Paint; start: number; end: number; late: boolean };
  taken?: boolean;
};
export type BoardDay = {
  day: string;
  weekday: string;
  date: number;
  marks: Mark[];
};

const SCALE = [8, 12, 16, 20];

const span = (from: number, to: number) => {
  const left = across(from);
  return { left: `${left}%`, width: `${Math.max(across(to) - left, 1)}%` };
};

/** The week as a coach's board: a row for each day, a plate for each skate from door to door,
 * and two flags for the hours that a person has. */
export function IceBoard({
  days,
  count,
  hours,
  chosen,
  setHours,
  choose,
}: {
  days: BoardDay[];
  /** How many a person can make, or null while that is not known. */
  count: number | null;
  hours: IceHours;
  chosen: string | null;
  setHours(hours: IceHours): void;
  choose(mark: Mark): void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const flag = (end: HoursEnd) => (
    <Flag
      end={end}
      hours={hours}
      set={(hour) => setHours(moveEnd(hours, end, hour))}
      at={(x) => {
        const box = track.current?.getBoundingClientRect();
        return box?.width
          ? FIRST + ((x - box.left) / box.width) * (LAST - FIRST)
          : null;
      }}
    />
  );
  let order = 0;
  return (
    <section
      className="calendar-find-ice__board"
      aria-label="Ice by day"
      style={{ "--rows": days.length } as CSSProperties}
    >
      <p className="calendar-find-ice__count" role="status">
        {count !== null && (
          <>
            <b aria-hidden>{count} fit</b>
            <span className="sr-only">{count} you can make</span>
          </>
        )}
      </p>
      <div className="calendar-find-ice__scale" aria-hidden>
        {SCALE.map((hour) => {
          const near =
            across(hour) - across(hours.from) < 24 ||
            across(hours.to) - across(hour) < 24;
          return (
            <span
              key={hour}
              data-near={near || undefined}
              style={{ left: `${across(hour)}%` }}
            >
              {hour === 12 ? "Noon" : hourWord(hour)}
            </span>
          );
        })}
      </div>
      {days.map(({ day, weekday, date, marks }) => (
        <div
          key={day}
          className="calendar-find-ice__day"
          data-off={!dayFits(day, hours.days) || undefined}
        >
          <span className="calendar-find-ice__date">
            <small>{weekday}</small> {date}
          </span>
          <div className="calendar-find-ice__track">
            {marks.map((mark) => {
              const { skate } = mark;
              if (!skate)
                return (
                  <span
                    key={mark.key}
                    className="calendar-find-ice__plan"
                    role="img"
                    aria-label={mark.label}
                    style={span(mark.from, mark.to)}
                  >
                    {mark.sign}
                  </span>
                );
              const long = mark.to - mark.from;
              const { style, ...paint } = paintProps(
                mark.key === chosen
                  ? "accent"
                  : skate.late
                    ? "steel"
                    : skate.paint,
              );
              return (
                <button
                  key={mark.key}
                  type="button"
                  className="calendar-find-ice__skate"
                  aria-label={mark.label}
                  aria-pressed={mark.key === chosen}
                  data-taken={mark.taken || undefined}
                  data-fits={(mark.key !== chosen && !skate.late) || undefined}
                  {...paint}
                  style={
                    {
                      ...style,
                      ...span(mark.from, mark.to),
                      "--at": order++,
                    } as CSSProperties
                  }
                  onClick={() => choose(mark)}
                >
                  <i
                    style={{
                      left: `${((skate.start - mark.from) / long) * 100}%`,
                      right: `${((mark.to - skate.end) / long) * 100}%`,
                    }}
                  >
                    {mark.sign}
                  </i>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="calendar-find-ice__limits" ref={track}>
        <span
          className="calendar-find-ice__shade"
          style={{ left: 0, width: `${across(hours.from)}%` }}
        />
        <span
          className="calendar-find-ice__shade"
          style={{ right: 0, width: `${100 - across(hours.to)}%` }}
        />
        {flag("from")}
        {flag("to")}
      </div>
    </section>
  );
}

const ENDS = { from: "Leave after", to: "Home by" };

function Flag({
  end,
  hours,
  set,
  at,
}: {
  end: HoursEnd;
  hours: IceHours;
  set(hour: number): void;
  /** The hour under a place on the screen. */
  at(x: number): number | null;
}) {
  /** How far from the flag's line the finger took it. */
  const held = useRef<number | null>(null);
  const hour = hours[end];
  const drag = (event: PointerEvent<HTMLButtonElement>) => {
    if (held.current === null) return;
    const to = at(event.clientX - held.current);
    if (to !== null) set(to);
  };
  return (
    <button
      type="button"
      role="slider"
      className="calendar-find-ice__flag"
      data-end={end}
      aria-label={ENDS[end]}
      aria-valuemin={FIRST}
      aria-valuemax={LAST}
      aria-valuenow={hour}
      aria-valuetext={hourWord(hour)}
      style={{ left: `${across(hour)}%` }}
      onPointerDown={(event) => {
        if (event.button) return;
        const flag = event.currentTarget;
        const box = flag.getBoundingClientRect();
        held.current = event.clientX - (end === "from" ? box.left : box.right);
        flag.setPointerCapture(event.pointerId);
        flag.dataset.held = "";
      }}
      onPointerMove={drag}
      onLostPointerCapture={(event) => {
        held.current = null;
        delete event.currentTarget.dataset.held;
      }}
      onKeyDown={(event) => {
        const next = keyHour(event.key, hour);
        if (next === null) return;
        event.preventDefault();
        set(next);
      }}
    >
      <b>{hourWord(hour)}</b>
    </button>
  );
}

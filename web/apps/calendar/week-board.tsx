import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { wearOf } from "../../../packages/ui/src/wear";
import { useBoardKeys } from "./board-keys";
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
import { weekLanes } from "./week-lanes";

/** Something on a day of the board, in hours after its midnight. */
export type Mark = {
  key: string;
  label: string;
  sign: ReactNode;
  /** From door to door, where the way there and back is known. */
  from: number;
  to: number;
  /** The thing itself, within the way there and back. Without it, it only blocks the time. */
  plate?: {
    paint: Paint;
    start: number;
    end: number;
    /** It is ice that fits, which stands out from the board in every theme. */
    fits?: boolean;
  };
  taken?: boolean;
};
export type BoardDay = {
  day: string;
  weekday: string;
  date: number;
  today: boolean;
  marks: Mark[];
};
/** The hours a person has, with what fits in them. */
export type BoardHours = {
  /** How many a person can make, or null while that is not known. */
  count: number | null;
  value: IceHours;
  set(hours: IceHours): void;
};

const SCALE = [8, 12, 16, 20];
const HELD = 4;
/** After this many the plates come in together. */
const LAST_IN = 12;

/** A late thing moves back by its least width, so that it ends within the day. */
const span = (from: number, to: number) => {
  const left = across(from);
  return {
    left: `min(${left}%, 100% - var(--least))`,
    width: `${Math.max(across(to) - left, 1)}%`,
  };
};
/** A thing that shares its hour: past the ones before it in the block, each as wide as its sign,
 * and the last one as long as it lasts. */
const beside = (mark: Mark, start: number, lane: number, of: number) => ({
  left: `min(max(${across(mark.from)}%, ${across(start)}% + ${lane} * var(--least)), 100% - ${of - lane} * var(--least))`,
  ...(lane < of - 1 && { width: "var(--least)" }),
});
const things = (count: number) =>
  count ? `, ${count} ${count === 1 ? "thing" : "things"}` : "";

/** The week as a coach's board: a row for each day and a plate for each thing on it. On a low
 * screen it folds to one row of days, each with a bar for what it holds. */
export function WeekBoard({
  days,
  hours,
  chosen,
  day: only,
  choose,
  chooseDay,
}: {
  days: BoardDay[];
  hours?: BoardHours;
  /** What is open under the board. */
  chosen: string | null;
  /** The one day whose things are listed. */
  day: string | null;
  choose(mark: Mark): void;
  chooseDay(day: string): void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const flag = (end: HoursEnd, { value, set }: BoardHours) => (
    <Flag
      end={end}
      hold={hold}
      hours={value}
      set={(hour) => {
        // A drag asks on each move of the pointer; only a new hour is news.
        const next = moveEnd(value, end, hour);
        if (next.from !== value.from || next.to !== value.to) set(next);
      }}
      at={(x) => {
        const box = track.current?.getBoundingClientRect();
        return box?.width
          ? FIRST + ((x - box.left) / box.width) * (LAST - FIRST)
          : null;
      }}
    />
  );
  // The count is spoken once, when a flag is let go, not at each step of a drag.
  const [held, hold] = useState(false);
  const [spoken, speak] = useState(hours?.count);
  if (!held && spoken !== hours?.count) speak(hours?.count);
  const full = useBoardKeys(".calendar-week-board__day");
  const fold = useBoardKeys(".calendar-week-board__fold > button");
  let order = 0;
  // Find ice lays what fits over a person's own hours; plans stand beside each other.
  const rows = days.map((row) => ({
    ...row,
    lanes: hours ? undefined : weekLanes(row.marks),
  }));
  return (
    <section
      className="calendar-week-board"
      aria-label="Week"
      style={{ "--rows": days.length } as CSSProperties}
    >
      <div
        className="calendar-week-board__full"
        role="toolbar"
        aria-label="Days"
        {...full}
      >
        <p className="calendar-week-board__count" role="status">
          {hours && hours.count !== null && (
            <>
              <b aria-hidden>{hours.count} fit</b>
              <span className="sr-only">{spoken} you can make</span>
            </>
          )}
        </p>
        <div className="calendar-week-board__scale" aria-hidden>
          {SCALE.map((hour) => {
            const room = hours
              ? Math.min(
                  across(hour) - across(hours.value.from),
                  across(hours.value.to) - across(hour),
                )
              : 100;
            return (
              <span
                key={hour}
                data-near={room < 24 ? "" : room < 32 ? "narrow" : undefined}
                style={{ left: `${across(hour)}%` }}
              >
                {hour === 12 ? "Noon" : hourWord(hour)}
              </span>
            );
          })}
        </div>
        {rows.map(({ day, weekday, date, today, marks, lanes }) => (
          <div
            key={day}
            className="calendar-week-board__day"
            data-off={(hours && !dayFits(day, hours.value.days)) || undefined}
            data-only={day === only || undefined}
          >
            <button
              type="button"
              className="calendar-week-board__date"
              data-day={day}
              aria-pressed={day === only}
              data-today={today || undefined}
              onClick={() => chooseDay(day)}
            >
              <small>{weekday}</small> {date}
            </button>
            <div className="calendar-week-board__track">
              {marks.map((mark, at) => {
                const { plate } = mark;
                const {
                  lane = 0,
                  of = 1,
                  start = mark.from,
                } = lanes?.[at] ?? {};
                if (!plate)
                  return (
                    <span
                      key={mark.key}
                      className="calendar-week-board__plan"
                      data-wear={wearOf(mark.key)}
                      role="img"
                      aria-label={mark.label}
                      style={span(mark.from, mark.to)}
                    >
                      {mark.sign}
                    </span>
                  );
                const long = mark.to - mark.from;
                const on = mark.key === chosen;
                const { style, ...paint } = paintProps(
                  on ? "accent" : plate.paint,
                );
                return (
                  <button
                    key={mark.key}
                    type="button"
                    data-wear={wearOf(mark.key)}
                    className="calendar-week-board__mark"
                    aria-label={mark.label}
                    aria-pressed={on}
                    data-taken={mark.taken || undefined}
                    data-fits={(!on && plate.fits) || undefined}
                    {...paint}
                    style={
                      {
                        ...style,
                        ...span(mark.from, mark.to),
                        ...(of > 1 && beside(mark, start, lane, of)),
                        "--at": Math.min(order++, LAST_IN),
                      } as CSSProperties
                    }
                    onClick={() => choose(mark)}
                  >
                    <i
                      style={
                        of > 1
                          ? { left: 0, right: 0 }
                          : {
                              left: `min(${((plate.start - mark.from) / long) * 100}%, 100% - var(--least))`,
                              right: `${((mark.to - plate.end) / long) * 100}%`,
                            }
                      }
                    >
                      {mark.sign}
                    </i>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {hours && (
          <div className="calendar-week-board__limits" ref={track}>
            <span
              className="calendar-week-board__shade"
              style={{ left: 0, width: `${across(hours.value.from)}%` }}
            />
            <span
              className="calendar-week-board__shade"
              style={{ right: 0, width: `${100 - across(hours.value.to)}%` }}
            />
            {flag("from", hours)}
            {flag("to", hours)}
          </div>
        )}
      </div>
      <div
        className="calendar-week-board__fold"
        role="toolbar"
        aria-label="Days"
        {...fold}
      >
        {days.map(({ day, weekday, date, today, marks }) => {
          const held = marks.filter(({ plate }) => plate);
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              aria-pressed={day === only}
              aria-label={`${weekday} ${date}${things(held.length)}`}
              data-today={today || undefined}
              onClick={() => chooseDay(day)}
            >
              <small>
                {weekday.slice(0, 1)}
                <span>{weekday.slice(1)}</span>
              </small>
              <b>{date}</b>
              <span>
                {held.slice(0, HELD).map(({ key, plate }) => (
                  <i key={key} {...paintProps(plate?.paint ?? "snow")} />
                ))}
              </span>
            </button>
          );
        })}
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
  hold,
}: {
  end: HoursEnd;
  hours: IceHours;
  set(hour: number): void;
  /** The hour under a place on the screen. */
  at(x: number): number | null;
  hold(held: boolean): void;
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
      className="calendar-week-board__flag"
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
        hold(true);
      }}
      onPointerMove={drag}
      onLostPointerCapture={(event) => {
        held.current = null;
        delete event.currentTarget.dataset.held;
        hold(false);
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

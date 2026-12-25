import { Temporal } from "@js-temporal/polyfill";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { drag, move } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { monthAndYear } from "../../../src/core/game-clock";
import { calendarGrid, dayButtonLabel } from "./dates";
import type { CalendarItem, CalendarRange } from "./model";
import { countWords, dayLeader } from "./words";

const LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const TURN = 48;

/** A month of days, each painted by the first thing on it. */
export function CalendarMonth({
  range,
  byDay,
  choose,
  small,
  marked,
}: {
  range: CalendarRange;
  byDay: Map<string, CalendarItem[]>;
  choose(day: string): void;
  /** Beside the agenda, without signs. */
  small?: boolean;
  /** The day shown as chosen, where it is not the range's own. */
  marked?: string;
}) {
  const selected = Temporal.PlainDate.from(range.day);
  const { from, weeks } = calendarGrid(range.day, true);
  const grid = useRef<HTMLFieldSetElement>(null);
  const focus = useRef(false);
  const name = useId();
  const month = range.day.slice(0, 7);
  const before = useRef(month);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the drawn day is what focus follows
  useLayoutEffect(() => {
    if (focus.current)
      grid.current
        ?.querySelector<HTMLElement>('[data-day][tabindex="0"]')
        ?.focus({ preventScroll: true });
    focus.current = false;
  }, [range.day]);
  useLayoutEffect(() => {
    if (before.current === month) return;
    const way = month > before.current ? 60 : -60;
    before.current = month;
    if (grid.current)
      move(
        grid.current,
        { translate: "0px 0px", opacity: 1 },
        { from: { translate: `${way}px 0px`, opacity: 0 }, ms: 260 },
      );
  }, [month]);

  const turn = useRef(choose);
  useEffect(() => {
    turn.current = (day) => choose(day);
  });
  const day = range.day;
  useEffect(() => {
    const element = grid.current;
    if (!element || small) return;
    return drag(element, {
      axis: "x",
      move: (way) => {
        element.style.translate = `${way}px`;
      },
      end: (way, speed) => {
        element.style.translate = "";
        if (Math.abs(way + speed * 120) >= TURN) {
          const at = Temporal.PlainDate.from(day);
          turn.current(at.add({ months: way < 0 ? 1 : -1 }).toString());
        } else if (way)
          move(
            element,
            { translate: "0px" },
            { from: { translate: `${way}px` }, ms: 260 },
          );
      },
    });
  }, [day, small]);

  function keys(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const offset = selected.dayOfWeek % 7;
    const page = event.shiftKey ? { years: 1 } : { months: 1 };
    const ways: Record<string, () => Temporal.PlainDate> = {
      ArrowLeft: () => selected.subtract({ days: 1 }),
      ArrowRight: () => selected.add({ days: 1 }),
      ArrowUp: () => selected.subtract({ days: 7 }),
      ArrowDown: () => selected.add({ days: 7 }),
      Home: () => selected.subtract({ days: offset }),
      End: () => selected.add({ days: 6 - offset }),
      PageUp: () => selected.subtract(page),
      PageDown: () => selected.add(page),
    };
    const next = ways[event.key]?.();
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    focus.current = true;
    choose(next.toString());
  }

  return (
    <div className="calendar-schedule__month" data-small={small || undefined}>
      <div className="calendar-schedule__month-letters" aria-hidden>
        {LETTERS.map((letter, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the seven weekdays never move
          <span key={at}>{letter}</span>
        ))}
      </div>
      <fieldset
        ref={grid}
        className="calendar-schedule__month-days"
        aria-labelledby={name}
        onKeyDown={keys}
      >
        <legend id={name} className="sr-only">
          {monthAndYear(selected)}
        </legend>
        {Array.from({ length: weeks * 7 }, (_, index) => {
          const date = Temporal.PlainDate.from(from).add({ days: index });
          const key = date.toString();
          const items = byDay.get(key) ?? [];
          const lead = dayLeader(items);
          const picked = key === range.day;
          const paint = lead
            ? paintProps(lead.look.off ? "steel" : lead.look.paint)
            : {};
          return (
            <button
              key={key}
              type="button"
              {...paint}
              className="calendar-schedule__month-day"
              data-day={key}
              data-plan={lead ? "" : undefined}
              data-outside={date.month !== selected.month || undefined}
              aria-pressed={key === (marked ?? range.day)}
              aria-current={key === range.today ? "date" : undefined}
              aria-label={`${dayButtonLabel(date)}${items.length ? `, ${countWords(items.length, "event")}` : ""}`}
              tabIndex={picked ? 0 : -1}
              onClick={() => choose(key)}
            >
              <span>{date.day}</span>
              {lead && !small && (
                <span className="calendar-schedule__month-sign">
                  {lead.look.sign}
                </span>
              )}
              {items.length > 1 && (
                <span className="calendar-schedule__month-more" aria-hidden>
                  {items
                    .filter((item) => item !== lead)
                    .slice(0, 3)
                    .map((item) => (
                      <i key={item.key} {...paintProps(item.look.paint)} />
                    ))}
                </span>
              )}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}

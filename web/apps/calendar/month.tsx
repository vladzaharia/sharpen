import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { drag, Group, IconButton, move } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { monthAndYear } from "../../../src/core/game-clock";
import { calendarGrid, dayButtonLabel } from "./dates";
import type { CalendarItem, CalendarRange } from "./model";
import { isOwn } from "./selection";
import { countWords, dayLeader, monthWords } from "./words";

const LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const TURN = 48;

/** The month that leads to a day: a press on one goes there, and the arrows turn the calendar. */
export function MonthPicker({
  range,
  choose,
  go = choose,
  ...month
}: Pick<
  Parameters<typeof CalendarMonth>[0],
  "range" | "byDay" | "choose" | "go" | "marked" | "every"
>) {
  return (
    <Group
      name={monthWords(range.day, range.today)}
      action={<MonthTurn {...{ range, choose }} />}
    >
      <CalendarMonth {...{ range, choose, go }} {...month} small />
    </Group>
  );
}

/** To the month before and the one after. */
export function MonthTurn({
  range,
  choose,
}: Pick<Parameters<typeof CalendarMonth>[0], "range" | "choose">) {
  const at = Temporal.PlainDate.from(range.day);
  const turn = (months: number) => choose(at.add({ months }).toString());
  return (
    <span className="calendar-schedule__month-turn">
      <IconButton
        label="Previous month"
        variant="quiet"
        onClick={() => turn(-1)}
      >
        <ChevronLeft size={24} aria-hidden />
      </IconButton>
      <IconButton label="Next month" variant="quiet" onClick={() => turn(1)}>
        <ChevronRight size={24} aria-hidden />
      </IconButton>
    </span>
  );
}

/** A month of days: one tone for a day with a plan of mine, one for every other day. */
export function CalendarMonth({
  range,
  byDay,
  choose,
  go = choose,
  small,
  marked,
  every,
  pick,
}: {
  range: Pick<CalendarRange, "day" | "today">;
  byDay: Map<string, CalendarItem[]>;
  choose(day: string): void;
  /** A press on a day, where that does more than the keys. */
  go?(day: string): void;
  /** The one that leads to a day, without signs. */
  small?: boolean;
  /** The day shown as chosen, where it is not the range's own. */
  marked?: string;
  /** Whatever is listed is for me: Find ice shows nothing else. */
  every?: boolean;
  /** Several days picked in a form, where `choose` only moves the cursor. */
  pick?: {
    on: Set<string>;
    /** Days before this one are closed. */
    from: string;
    /** What each day already holds, drawn as bars. */
    held: Map<string, number>;
    label(day: string): string;
    toggle(day: string): void;
  };
}) {
  const selected = Temporal.PlainDate.from(range.day);
  const shown = calendarGrid(range.day, true);
  const { from } = shown;
  // Six weeks where something stands under it, so that turning the month moves nothing.
  const weeks = pick || small ? 6 : shown.weeks;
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
    <div
      className="calendar-schedule__month"
      data-small={small || undefined}
      data-pick={pick ? true : undefined}
    >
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
          {pick ? "Days" : monthAndYear(selected)}
        </legend>
        {Array.from({ length: weeks * 7 }, (_, index) => {
          const date = Temporal.PlainDate.from(from).add({ days: index });
          const key = date.toString();
          const items = byDay.get(key) ?? [];
          const lead = dayLeader(items);
          const picked = key === range.day;
          const on = pick?.on.has(key);
          const bars = pick
            ? Array.from(
                { length: Math.min(3, pick.held.get(key) ?? 0) },
                (_, bar) => String(bar),
              )
            : [];
          const own =
            on ||
            items.some((item) => !item.look.off && (every || isOwn(item)));
          return (
            <button
              key={key}
              type="button"
              {...(own ? paintProps("accent") : {})}
              className="calendar-schedule__month-day"
              data-day={key}
              data-plan={own || undefined}
              data-outside={date.month !== selected.month || undefined}
              disabled={pick && key < pick.from}
              aria-pressed={pick ? on : key === (marked ?? range.day)}
              aria-current={key === range.today ? "date" : undefined}
              aria-label={
                pick
                  ? pick.label(key)
                  : `${dayButtonLabel(date)}${items.length ? `, ${countWords(items.length, "event")}` : ""}`
              }
              tabIndex={picked ? 0 : -1}
              onClick={() => (pick ? pick.toggle(key) : go(key))}
            >
              <span>{date.day}</span>
              {lead && !small && (
                <span className="calendar-schedule__month-sign">
                  {lead.look.sign}
                </span>
              )}
              {!pick && !small && items.length > 1 && (
                <small className="calendar-schedule__month-count" aria-hidden>
                  +{items.length - 1}
                </small>
              )}
              {bars.length > 0 && (
                <span className="calendar-schedule__month-more" aria-hidden>
                  {bars.map((bar) => (
                    <i key={bar} />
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

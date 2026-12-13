import { Temporal } from "@js-temporal/polyfill";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, IconButton } from "./buttons.js";
import {
  crossesUnavailable,
  type DateChoice,
  type DateLimits,
  defaultZone,
  maximum,
  minimum,
  plainDate,
  unavailable,
} from "./date-values.js";

type Day = Temporal.PlainDate;
type View = "day" | "month" | "year";
export type CalendarSettings = DateLimits & {
  label: string;
  initialDate?: string;
  firstDayOfWeek?: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  locale?: string;
  timeZone?: string;
  disabled?: boolean;
};
type Props = CalendarSettings &
  DateChoice & {
    initialFocus?: RefObject<HTMLButtonElement | null>;
  };

function useToday(timeZone: string) {
  const [today, setToday] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      clearTimeout(timer);
      const now = Temporal.Now.zonedDateTimeISO(timeZone);
      setToday(now.toPlainDate().toString());
      const next = now.add({ days: 1 }).startOfDay();
      timer = setTimeout(
        update,
        next.epochMilliseconds - now.epochMilliseconds,
      );
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      clearTimeout(timer);
    };
  }, [timeZone]);
  return today;
}

const yearPage = (year: number) => year - ((year - 1) % 12);
const same = (a: Day, b: Day, view: View) =>
  a.year === b.year &&
  (view === "year" ||
    (a.month === b.month && (view === "month" || a.day === b.day)));

function move(date: Day, view: View, count: number) {
  if (view === "day") return date.add({ days: count });
  if (view === "month") return date.add({ months: count });
  return date.add({ years: count });
}
function page(date: Day, view: View, count: number) {
  return view === "day"
    ? date.add({ months: count })
    : date.add({ years: count * (view === "year" ? 12 : 1) });
}

export function Calendar(props: Props) {
  const {
    label,
    locale = "en-US",
    firstDayOfWeek = 7,
    timeZone = defaultZone,
    disabled,
    initialFocus,
    unavailableDates,
  } = props;
  const today = useToday(timeZone);
  const [view, setView] = useState<View>("day");
  const [cursor, setCursor] = useState<Day | null>(null);
  const grid = useRef<HTMLTableElement>(null);
  const focus = useRef(false);
  const first = plainDate(props.min ?? minimum);
  const last = plainDate(props.max ?? maximum);
  if (!first || !last || Temporal.PlainDate.compare(first, last) > 0)
    throw new RangeError("Use ordered YYYY-MM-DD bounds.");
  const start = props.mode === "range" ? props.value.start : props.value;
  const end = props.mode === "range" ? props.value.end : "";
  const pending = props.mode === "range" && !!start && !end;
  const clamp = (day: Day) =>
    Temporal.PlainDate.compare(day, first) < 0
      ? first
      : Temporal.PlainDate.compare(day, last) > 0
        ? last
        : day;
  const seed =
    plainDate(start) ?? plainDate(props.initialDate ?? "") ?? plainDate(today);

  // Keep the roving target when picking a range in either direction. A
  // controlled replacement from outside the calendar follows its own start.
  useLayoutEffect(() => {
    setCursor((current) =>
      current && start && ![start, end].includes(current.toString())
        ? null
        : current,
    );
  }, [start, end]);
  useLayoutEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    grid.current
      ?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
      ?.focus();
  });

  if (!seed && !cursor) return null;
  const active = clamp(cursor ?? seed ?? first);
  const dayView = view === "day";
  const yearView = view === "year";
  const width = dayView ? 7 : 3;
  const monthStart = active.with({ day: 1 });
  const offset = (monthStart.dayOfWeek - firstDayOfWeek + 7) % 7;
  const base = dayView
    ? monthStart.subtract({ days: offset })
    : active.with({
        month: 1,
        day: 1,
        year: yearView ? yearPage(active.year) : active.year,
      });
  const numbers = new Intl.NumberFormat(locale, { useGrouping: false });
  const title = dayView
    ? active.toLocaleString(locale, { month: "short", year: "numeric" })
    : yearView
      ? `${numbers.format(base.year)}–${numbers.format(Math.min(9999, base.year + 11))}`
      : numbers.format(active.year);
  const period = dayView ? "month" : yearView ? "12 years" : "year";

  function point(day: Day, nextView = view, takeFocus = true) {
    focus.current = takeFocus;
    setCursor(clamp(day));
    setView(nextView);
  }

  function choose(day: Day) {
    if (view !== "day") {
      point(
        day.with({
          day: active.day,
          month: yearView ? active.month : day.month,
        }),
        yearView ? "month" : "day",
      );
      return;
    }
    const date = day.toString();
    point(day);
    if (props.mode !== "range") props.onValueChange(date);
    else if (!pending) props.onValueChange({ start: date, end: "" });
    else
      props.onValueChange(
        date < start ? { start: date, end: start } : { start, end: date },
      );
  }

  function keyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    day: Day,
    column: number,
  ) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const direction =
      getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    const distances: Record<string, number> = {
      ArrowLeft: -direction,
      ArrowRight: direction,
      ArrowUp: -width,
      ArrowDown: width,
      Home: -column,
      End: width - column - 1,
    };
    const amount = distances[event.key];
    if (amount !== undefined) point(move(day, view, amount));
    else if (event.key === "PageUp" || event.key === "PageDown") {
      const step = event.key === "PageUp" ? -1 : 1;
      point(
        event.shiftKey && dayView
          ? day.add({ years: step })
          : page(day, view, step),
      );
    } else return;
    event.preventDefault();
  }

  function shift(step: number) {
    const next = clamp(page(active, view, step));
    const blocked = yearView
      ? yearPage(active.year) === yearPage(next.year)
      : same(active, next, dayView ? "month" : "year");
    return (
      <IconButton
        label={`${step < 0 ? "Previous" : "Next"} ${period}`}
        disabled={disabled}
        aria-disabled={blocked || undefined}
        variant="quiet"
        onClick={blocked ? undefined : () => point(next, view, false)}
      >
        {step < 0 ? <ChevronLeft aria-hidden /> : <ChevronRight aria-hidden />}
      </IconButton>
    );
  }

  function cell(day: Day, column: number) {
    const date = day.toString();
    if (day.year < 1 || day.year > 9999) return <td key={date} />;
    const blocked = dayView
      ? unavailable(date, props) ||
        (pending && crossesUnavailable(start, date, unavailableDates))
      : !same(clamp(day), day, view);
    const selected =
      dayView && (date === start || (!!end && date >= start && date <= end));
    const edge = selected && (date === start || date === end);
    const current = same(active, day, view);
    return (
      // biome-ignore lint/a11y/useAriaPropsSupportedByRole: The table's grid role gives each td a gridcell role. Its button takes focus.
      <td key={date} aria-selected={selected}>
        <button
          ref={current ? initialFocus : undefined}
          type="button"
          tabIndex={current ? 0 : -1}
          disabled={disabled}
          aria-disabled={blocked || undefined}
          aria-current={dayView && date === today ? "date" : undefined}
          aria-label={
            dayView
              ? day.toLocaleString(locale, { dateStyle: "full" })
              : undefined
          }
          data-edge={edge || undefined}
          data-outside={(dayView && day.month !== active.month) || undefined}
          onClick={blocked ? undefined : () => choose(day)}
          onKeyDown={(event) => keyDown(event, day, column)}
        >
          {dayView
            ? numbers.format(day.day)
            : yearView
              ? numbers.format(day.year)
              : day.toLocaleString(locale, { month: "short" })}
        </button>
      </td>
    );
  }

  return (
    <div
      className="ui-calendar"
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape" || dayView) return;
        event.preventDefault();
        event.stopPropagation();
        point(active, yearView ? "month" : "day");
      }}
    >
      <div className="ui-calendar-heading">
        {shift(-1)}
        <div aria-live="polite" aria-atomic="true">
          {yearView ? (
            title
          ) : (
            <Button
              disabled={disabled}
              variant="quiet"
              onClick={() => point(active, dayView ? "month" : "year")}
            >
              <span className="sr-only">
                Choose {dayView ? "month" : "year"},{" "}
              </span>
              {title}
              <ChevronDown size={16} aria-hidden />
            </Button>
          )}
        </div>
        {shift(1)}
      </div>
      <table
        ref={grid}
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: The WAI date grid uses a table with one roving button target.
        role="grid"
        aria-label={`${label}, ${title}`}
        aria-multiselectable={props.mode === "range" || undefined}
      >
        {dayView && (
          <thead>
            <tr>
              {Array.from({ length: 7 }, (_, i) => {
                const day = base.add({ days: i });
                return (
                  <th
                    scope="col"
                    key={day.dayOfWeek}
                    aria-label={day.toLocaleString(locale, { weekday: "long" })}
                  >
                    {day.toLocaleString(locale, { weekday: "narrow" })}
                  </th>
                );
              })}
            </tr>
          </thead>
        )}
        <tbody>
          {Array.from({ length: dayView ? 6 : 4 }, (_, row) => (
            <tr key={move(base, view, row * width).toString()}>
              {Array.from({ length: width }, (_, column) =>
                cell(move(base, view, row * width + column), column),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

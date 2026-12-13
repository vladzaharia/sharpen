import { Temporal } from "@js-temporal/polyfill";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  type KeyboardEvent,
  type TouchEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Crest } from "../../brand";
import { Button, Field, Form, IconButton, Sheet } from "../../ui";
import { calendarGrid, dayButtonLabel } from "./dates";
import type { CalendarItem, CalendarRange } from "./model";
import { calendarDate } from "./search";

type DayProps = {
  range: CalendarRange;
  choose: (day: string) => void;
};

function JumpToDate({
  range,
  choose,
  close,
}: DayProps & { close: () => void }) {
  const id = useId();
  const [value, setValue] = useState(range.day);
  return (
    <Sheet
      title="Go to date"
      onClose={close}
      footer={
        <Button type="submit" variant="primary" form={id}>
          Go to date
        </Button>
      }
    >
      <Form
        id={id}
        onSubmit={(event) => {
          event.preventDefault();
          if (!calendarDate(value)) return;
          close();
          choose(value);
        }}
      >
        <Field label="Date">
          <input
            type="date"
            required
            min="0001-01-01"
            max="9999-12-31"
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        </Field>
      </Form>
    </Sheet>
  );
}

function Shift({
  label,
  move,
}: {
  label: "day" | "week" | "month";
  move: (step: number) => void;
}) {
  return (
    <div className="calendar-shift" data-unit={label}>
      <IconButton
        label={`Previous ${label}`}
        variant="quiet"
        onClick={() => move(-1)}
      >
        <ChevronLeft size={18} aria-hidden />
      </IconButton>
      <IconButton
        label={`Next ${label}`}
        variant="quiet"
        onClick={() => move(1)}
      >
        <ChevronRight size={18} aria-hidden />
      </IconButton>
    </div>
  );
}

export function periodLabel(range: CalendarRange) {
  const date = Temporal.PlainDate.from(range.day);
  if (range.view === "month")
    return date.toLocaleString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  return (
    date.toLocaleString("en-US", { month: "short", day: "numeric" }) +
    "–" +
    date.add({ days: 6 }).toLocaleString("en-US", {
      month: date.daysInMonth - date.day < 6 ? "short" : undefined,
      day: "numeric",
    })
  );
}

export function CalendarPeriod({ range, choose }: DayProps) {
  return (
    <div className="calendar-period">
      <h2 aria-live="polite" aria-atomic="true">
        {periodLabel(range)}
      </h2>
      <Shift
        label={range.view === "month" ? "day" : "week"}
        move={(step) =>
          choose(
            Temporal.PlainDate.from(range.day)
              .add({ days: step * (range.view === "month" ? 1 : 7) })
              .toString(),
          )
        }
      />
    </div>
  );
}

function Marker({ entries }: { entries?: CalendarItem[] }) {
  if (!entries?.length) return null;
  const team = entries.find((entry) => entry.marker?.logoUrl)?.marker;
  return (
    <span
      className="calendar-marker"
      aria-hidden
      data-extra={entries.length > 1 ? `+${entries.length - 1}` : undefined}
    >
      {team?.logoUrl ? <Crest team={team} size={22} decorative /> : <i />}
    </span>
  );
}

/** The grid has a single tab stop. On small screens Agenda displays just
 * the selected week. The same dates expand into a month beside the list. */
export function CalendarDays({
  range,
  choose,
  byDay,
}: DayProps & { byDay: Map<string, CalendarItem[]> }) {
  const { day, view, today } = range;
  const [jump, setJump] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const selected = Temporal.PlainDate.from(day);
  const { from, weeks } = calendarGrid(day, true);
  const week = calendarGrid(day, false).from;
  const month = view === "month";
  const through = selected.add({ days: 7 }).toString();
  const nextWeek = week.add({ days: 7 });
  function move(step: number) {
    choose(selected.add(month ? { months: step } : { weeks: step }).toString());
  }
  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const offset = selected.dayOfWeek % 7;
    const distance: Record<string, Temporal.DurationLike> = {
      ArrowLeft: { days: -1 },
      ArrowRight: { days: 1 },
      ArrowUp: { days: -7 },
      ArrowDown: { days: 7 },
      Home: { days: -offset },
      End: { days: 6 - offset },
      PageUp: event.shiftKey ? { years: -1 } : { months: -1 },
      PageDown: event.shiftKey ? { years: 1 } : { months: 1 },
    };
    const delta = distance[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = selected.add(delta).toString();
    if (next === day || !calendarDate(next)) return;
    focus.current = true;
    choose(next);
  }
  useLayoutEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    const button = root.current?.querySelector<HTMLButtonElement>(
      "[data-day][aria-pressed=true]",
    );
    if (button?.dataset.day === day) button.focus();
  }, [day]);

  function endSwipe(event: TouchEvent) {
    const origin = touch.current;
    touch.current = null;
    const point = event.changedTouches[0];
    if (!origin || !point || event.touches.length > 0) return;
    const x = point.clientX - origin.x;
    const y = point.clientY - origin.y;
    if (Math.abs(x) >= 48 && Math.abs(x) > Math.abs(y) * 2)
      move(x < 0 ? 1 : -1);
  }
  const heading = selected.toLocaleString("en-US", {
    month: month ? "long" : "short",
    year: "numeric",
  });
  return (
    <section className="calendar-dates" aria-label="Choose a date">
      <div className="calendar-date-actions">
        <Button
          className="calendar-jump"
          variant="quiet"
          aria-label={`${heading}, go to date`}
          aria-haspopup="dialog"
          onClick={() => setJump(true)}
        >
          {heading} <ChevronDown aria-hidden size={16} />
        </Button>
        <Button variant="quiet" onClick={() => choose(today)}>
          Today
        </Button>
        <Shift
          label="month"
          move={(months) => choose(selected.add({ months }).toString())}
        />
        {!month && <Shift label="week" move={move} />}
      </div>
      <div
        ref={root}
        className="calendar-days"
        onTouchStart={(event) => {
          const first = event.touches[0];
          touch.current =
            event.touches.length === 1 && first
              ? { x: first.clientX, y: first.clientY }
              : null;
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={endSwipe}
      >
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name) => (
          <span key={name} className="calendar-weekday" aria-hidden>
            {name[0]}
            <span>{name.slice(1)}</span>
          </span>
        ))}
        {Array.from({ length: weeks * 7 }, (_, i) => {
          const date = from.add({ days: i });
          const id = date.toString();
          const entries = byDay.get(id);
          const count = entries?.length ?? 0;
          const shown =
            Temporal.PlainDate.compare(date, week) >= 0 &&
            Temporal.PlainDate.compare(date, nextWeek) < 0;
          const label = `${dayButtonLabel(date)}, ${count} ${count === 1 ? "event" : "events"}`;
          return (
            <button
              key={id}
              type="button"
              data-day={id}
              data-week={shown || undefined}
              data-range={(!month && id >= day && id < through) || undefined}
              data-outside={date.month !== selected.month || undefined}
              tabIndex={day === id ? 0 : -1}
              aria-pressed={day === id}
              aria-current={id === today ? "date" : undefined}
              aria-label={label}
              onClick={() => choose(id)}
              onKeyDown={keyDown}
            >
              {date.day}
              <Marker entries={entries} />
            </button>
          );
        })}
      </div>
      {jump && (
        <JumpToDate
          range={range}
          choose={choose}
          close={() => setJump(false)}
        />
      )}
    </section>
  );
}

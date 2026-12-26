import { Temporal } from "@js-temporal/polyfill";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  LocateFixed,
  SlidersHorizontal,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button, Field, Form, IconButton } from "../../../packages/ui/src";
import { Task } from "../../shell/side";
import type { CalendarRange, CalendarView } from "./model";
import { calendarDate } from "./search";
import { rangeWords } from "./words";

/** The name of the days, the way to other days, and the ways to look at them. */
export function CalendarHead({
  range,
  choose,
  show,
  filters,
  set,
  onFilter,
  tour,
  slab,
  action,
  hours,
}: {
  range: CalendarRange;
  choose(day: string): void;
  show(view: CalendarView): void;
  /** How many filters are set. */
  filters: number;
  /** What is set, in words. */
  set: string;
  onFilter?(): void;
  /** The name by which a tour finds the filter control. */
  tour?: string;
  /** What the calendar shows. */
  slab?: ReactNode;
  /** The one thing to do here, at the end of the line of the days. */
  action?: ReactNode;
  /** The hours to find ice in: what they are, and whether they are narrowed. */
  hours?: { word: string; set: boolean; ask(): void };
}) {
  const [jumping, setJumping] = useState(false);
  const { day, today, view } = range;
  const unit = view === "month" ? "month" : "week";
  const at = Temporal.PlainDate.from(day);
  const turn = (way: number) =>
    choose(
      at.add(view === "month" ? { months: way } : { days: way * 7 }).toString(),
    );
  const words = rangeWords(range);
  const tools = (
    <>
      {hours && (
        <span className="calendar-schedule__head-filter">
          <IconButton
            label={`Hours, ${hours.word}`}
            aria-haspopup="dialog"
            onClick={hours.ask}
          >
            <Clock size={20} aria-hidden />
          </IconButton>
          {hours.set && <b aria-hidden />}
        </span>
      )}
      {onFilter && (
        <span className="calendar-schedule__head-filter" data-tour={tour}>
          <IconButton
            label={`Filter, ${set}`}
            aria-haspopup="dialog"
            onClick={onFilter}
          >
            <SlidersHorizontal size={20} aria-hidden />
          </IconButton>
          {filters > 0 && <b aria-hidden>{filters}</b>}
        </span>
      )}
    </>
  );
  return (
    <div className="calendar-schedule__head">
      <div className="calendar-schedule__head-days">
        <button
          type="button"
          className="calendar-schedule__head-name"
          data-long={/\d/.test(words) || undefined}
          aria-haspopup="dialog"
          aria-label={`${words}, go to date`}
          onClick={() => setJumping(true)}
        >
          {/* A day stays with its month where the name takes two lines. */}
          {words.replace(/([a-z]{3}) (?=\d)/g, "$1\u00a0")}
          <ChevronDown size={18} aria-hidden />
        </button>
        {day !== today && (
          <Button
            variant="quiet"
            className="calendar-schedule__today"
            onClick={() => choose(today)}
          >
            <LocateFixed size={22} aria-hidden />
            <span>Today</span>
          </Button>
        )}
        <IconButton
          label={`Previous ${unit}`}
          variant="quiet"
          onClick={() => turn(-1)}
        >
          <ChevronLeft size={24} aria-hidden />
        </IconButton>
        <IconButton
          label={`Next ${unit}`}
          variant="quiet"
          onClick={() => turn(1)}
        >
          <ChevronRight size={24} aria-hidden />
        </IconButton>
        <IconButton
          label="Month"
          variant="quiet"
          aria-pressed={view === "month"}
          onClick={() => show(view === "month" ? "agenda" : "month")}
        >
          <CalendarDays size={22} aria-hidden />
        </IconButton>
        {!slab && tools}
        {action}
      </div>
      {slab && (
        <div className="calendar-schedule__head-tools">
          {slab}
          {tools}
        </div>
      )}
      {jumping && (
        <JumpToDate day={day} choose={choose} close={() => setJumping(false)} />
      )}
    </div>
  );
}

export function JumpToDate({
  day,
  choose,
  close,
}: {
  day: string;
  choose(day: string): void;
  close(): void;
}) {
  const id = useId();
  const [value, setValue] = useState(day);
  return (
    <Task
      title="Go to date"
      paint="snow"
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
    </Task>
  );
}

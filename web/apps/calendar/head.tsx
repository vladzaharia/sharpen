import { Temporal } from "@js-temporal/polyfill";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  Button,
  Field,
  Form,
  IconButton,
  Sheet,
} from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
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
  children,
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
  children?: ReactNode;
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
          {words}
          <ChevronDown size={18} aria-hidden />
        </button>
        {day !== today && (
          <Button variant="quiet" onClick={() => choose(today)}>
            Today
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
      </div>
      <div className="calendar-schedule__head-tools">
        <Slab
          label="Calendar view"
          options={[
            { value: "agenda", label: "Agenda" },
            { value: "month", label: "Month" },
          ]}
          value={view}
          onChange={show}
        />
        {onFilter && (
          <span
            className="calendar-schedule__head-filter"
            data-tour={tour}
          >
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
        {children}
      </div>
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

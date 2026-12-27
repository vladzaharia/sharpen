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
import { type CSSProperties, type ReactNode, useState } from "react";
import { Button, IconButton } from "../../../packages/ui/src";
import { Task } from "../../shell/side";
import type { CalendarItem, CalendarRange, CalendarView } from "./model";
import { CalendarMonth, MonthTurn } from "./month";
import { monthWords, rangeWords } from "./words";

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
  byDay,
  every,
  beside,
}: {
  range: CalendarRange;
  /** What the days of the month hold, for the month that the name opens. */
  byDay: Map<string, CalendarItem[]>;
  every?: boolean;
  /** The month stands beside the days, so the name leads to no other. */
  beside: boolean;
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
  const words = rangeWords(range, beside);
  const away = day !== today;
  // The signs beside the name, so that its size leaves them their room.
  const signs = 3 + (slab ? 0 : +!!hours + +!!onFilter);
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
      <div
        className="calendar-schedule__head-days"
        data-act={action ? "" : undefined}
        data-week={view === "month" || !away || beside ? undefined : "away"}
        style={
          {
            "--signs": signs,
            // "Dec 27 to Jan 2" and all shorter names have one size.
            "--letters": Math.max(16, words.length),
          } as CSSProperties
        }
      >
        {beside || view === "month" ? (
          <h2 className="calendar-schedule__head-name">{words}</h2>
        ) : (
          <button
            type="button"
            className="calendar-schedule__head-name"
            aria-haspopup="dialog"
            aria-label={`${words}, go to date`}
            onClick={() => setJumping(true)}
          >
            {words}
            <ChevronDown size={18} aria-hidden />
          </button>
        )}
        {away && (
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
          className="calendar-schedule__head-month"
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
        <Task
          title={monthWords(day, today)}
          paint="black"
          onClose={() => setJumping(false)}
          footer={
            <Button
              onClick={() => {
                setJumping(false);
                show("month");
              }}
            >
              <CalendarDays size={20} aria-hidden />
              Month
            </Button>
          }
        >
          <div className="calendar-schedule__jump">
            <MonthTurn {...{ range, choose }} />
            <CalendarMonth
              {...{ range, byDay, every, choose }}
              go={(next) => {
                setJumping(false);
                choose(next);
              }}
              small
            />
          </div>
        </Task>
      )}
    </div>
  );
}

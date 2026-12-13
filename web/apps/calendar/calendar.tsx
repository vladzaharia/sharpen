import { Temporal } from "@js-temporal/polyfill";
import { ArrowRight } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import type { Search } from "../../router";
import { Segmented } from "../../team/segmented";
import { Button, Empty } from "../../ui";
import styles from "./calendar.css?url";
import { CalendarDays, CalendarPeriod, periodLabel } from "./days";
import { CalendarFilter } from "./filters";
import type { CalendarFilters, CalendarRange } from "./model";
import { useCalendarReturn } from "./return";
import { CalendarEntry, CalendarRowStyles } from "./row";
import { calendarDate, calendarSearch, calendarSelection } from "./search";
import {
  type Choices,
  calendarFilters,
  calendarRows,
  categoriesFor,
  cleared,
} from "./selection";

type CalendarProps = Choices & {
  guild: string;
  range: CalendarRange;
  search: Search;
  timeZone: string;
  now: number;
  actions?: ReactNode;
  busy?: boolean;
  unavailable?: boolean;
  notice?: ReactNode;
  onChange: (selection: Search, teamId?: string) => void;
};

export function Calendar({
  guild,
  range,
  search,
  timeZone,
  now,
  onChange,
  actions,
  busy,
  unavailable,
  notice,
  ...choices
}: CalendarProps) {
  const { ice, teamId } = choices;
  const { day, view } = range;
  const filters = calendarFilters(search, choices);
  const { visible, byDay, window } = calendarRows(
    choices,
    range,
    filters,
    timeZone,
    now,
  );
  const requested = calendarSelection(search);
  const pending = !!busy || !!ice.busy;
  const incomplete =
    unavailable ||
    (typeof ice.unavailable === "function"
      ? ice.unavailable(window)
      : ice.unavailable);
  // A failed or pending feed cannot tell us which of its filters are still
  // valid. Carry the requested choices through date, view and mode changes.
  const selection =
    pending || incomplete
      ? { day, view, mode: filters.mode, ...requested }
      : calendarSearch(range, filters);
  const position = useCalendarReturn(guild, teamId, requested, pending);
  const followingToday = useRef(!calendarDate(search.day));
  const previousToday = useRef(range.today);
  const replacing = useRef<string | null>(null);

  useEffect(() => {
    // Give a direct link a complete, stable return address. Do not discard
    // filters during a failed read or switch modes after the first ice pick.
    if (pending) return;
    if (followingToday.current && range.today !== previousToday.current) {
      previousToday.current = range.today;
      onChange({ ...selection, day: range.today }, teamId);
      return;
    }
    const current = JSON.stringify(requested);
    const target = JSON.stringify(selection);
    // Navigation is asynchronous. An unrelated render can arrive with the
    // old search while the router is still replacing this very same entry.
    if (current === target) replacing.current = null;
    else if (!incomplete && replacing.current !== target) {
      replacing.current = target;
      onChange(selection, teamId);
    }
  }, [
    pending,
    incomplete,
    onChange,
    range.today,
    selection,
    requested,
    teamId,
  ]);

  function choose(next: string) {
    if (!calendarDate(next)) return;
    followingToday.current = next === range.today;
    onChange({ ...selection, day: next }, teamId);
  }
  function apply(next: CalendarFilters, team = teamId) {
    onChange(calendarSearch(range, next), team);
  }
  const hasOptions = categoriesFor(choices).length > 0;
  const filtered =
    filters.types.length ||
    filters.rinks.length ||
    filters.teams.length ||
    filters.region;
  const showAll = filters.mode === "mine" && ice.types.length > 0;
  const next = () =>
    choose(Temporal.PlainDate.from(day).add({ days: 7 }).toString());
  return (
    <div className="calendar" data-view={view} {...position}>
      <link rel="stylesheet" href={styles} precedence="calendar" />
      <CalendarRowStyles />
      <header className="calendar-heading">
        <h1>Calendar</h1>
        <Segmented label="Calendar view" hideLabel fill>
          {(["agenda", "month"] as const).map((option) => (
            <Button
              key={option}
              aria-pressed={view === option}
              onClick={() => onChange({ ...selection, view: option }, teamId)}
            >
              {option === "agenda" ? "Agenda" : "Month"}
            </Button>
          ))}
        </Segmented>
        {actions && <div className="calendar-tools">{actions}</div>}
      </header>
      <div className="calendar-controls">
        <Segmented label="Show" fill hideLabel>
          {(["mine", "all"] as const).map((mode) => (
            <Button
              key={mode}
              aria-pressed={filters.mode === mode}
              onClick={() => onChange({ ...selection, mode }, teamId)}
            >
              {mode === "mine" ? "My plans" : "All events"}
            </Button>
          ))}
        </Segmented>
        {hasOptions && (
          <CalendarFilter {...{ filters, choices, range, timeZone, apply }} />
        )}
      </div>
      <div className="calendar-body-grid">
        <CalendarDays range={range} byDay={byDay} choose={choose} />
        <section
          className="calendar-events"
          aria-label="Events"
          aria-busy={pending}
        >
          <CalendarPeriod range={range} choose={choose} />
          {notice}
          {typeof ice.notice === "function" ? ice.notice(window) : ice.notice}
          {visible.length > 0 ? (
            <ul className="calendar-list" aria-label={periodLabel(range)}>
              {visible.map(({ item, day }) => (
                <CalendarEntry
                  key={item.key}
                  value={{ key: item.key, day, today: range.today }}
                >
                  {item.row}
                </CalendarEntry>
              ))}
            </ul>
          ) : pending ? (
            <div className="calendar-loading" role="status">
              <span className="sr-only">Loading events</span>
            </div>
          ) : (
            !incomplete && (
              <Empty
                action={
                  filtered ? (
                    <Button onClick={() => apply(cleared(filters.mode))}>
                      Clear filters
                    </Button>
                  ) : showAll ? (
                    <Button onClick={() => apply({ ...filters, mode: "all" })}>
                      All events
                    </Button>
                  ) : null
                }
              >
                {filtered
                  ? "No matching events."
                  : filters.mode === "mine"
                    ? "No plans."
                    : "No events."}
              </Empty>
            )
          )}
          {hasOptions && view === "agenda" && (
            <Button variant="quiet" className="calendar-next" onClick={next}>
              Next 7 days <ArrowRight aria-hidden size={16} />
            </Button>
          )}
        </section>
      </div>
    </div>
  );
}

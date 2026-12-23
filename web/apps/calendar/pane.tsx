import { Temporal } from "@js-temporal/polyfill";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Button, Group, ListRow, RowList } from "../../../packages/ui/src";
import { clock } from "../player/shared";
import { calendarDay } from "./dates";
import { ModeSlab } from "./filters";
import { JumpToDate } from "./head";
import type {
  CalendarFilters,
  CalendarItem,
  CalendarRange,
  DayLook,
} from "./model";
import { CalendarMonth } from "./month";
import { waiting } from "./selection";
import { waitsOf } from "./waits";
import { dayParts } from "./words";

const SHOWN = 4;

/** Beside the days while none is open: the month, and what still waits for an answer. */
export function CalendarPane({
  range,
  byDay,
  items,
  filters,
  now,
  zone,
  canShowAll,
  choose,
  apply,
  openItem,
  askAll,
  children,
}: {
  range: CalendarRange;
  byDay: Map<string, CalendarItem[]>;
  items: CalendarItem[];
  filters: CalendarFilters;
  now: number;
  zone: string;
  canShowAll: boolean;
  choose(day: string): void;
  apply(filters: CalendarFilters): void;
  openItem(item: CalendarItem, day: string): void;
  /** Every plan that waits for an answer, from the day of the first. */
  askAll(day: string): void;
  children?: ReactNode;
}) {
  const [jumping, setJumping] = useState(false);
  const asks = waiting(items, now);
  const dayOf = (item: CalendarItem) =>
    calendarDay(item.startsAt, item.timeZone ?? zone);
  return (
    <div className="calendar-schedule__pane">
      <ModeSlab
        value={filters.mode}
        all={canShowAll}
        onChange={(mode) => apply({ ...filters, mode })}
      />
      {range.view === "agenda" && (
        <Group
          name={Temporal.PlainDate.from(range.day).toLocaleString("en-US", {
            month: "long",
          })}
          action={
            <Button aria-haspopup="dialog" onClick={() => setJumping(true)}>
              Go to date
            </Button>
          }
        >
          <CalendarMonth small range={range} byDay={byDay} choose={choose} />
        </Group>
      )}
      {asks.length > 0 && filters.mode !== "asks" && (
        <Group
          name="No reply yet"
          action={
            <Button onClick={() => askAll(dayOf(asks[0] as CalendarItem))}>
              All replies
            </Button>
          }
        >
          <RowList label="No reply yet" cells={{ lead: true, fact: true }}>
            {asks.slice(0, SHOWN).map((item) => {
              const day = dayOf(item);
              return (
                <ComingRow
                  key={item.key}
                  look={item.look}
                  startsAt={item.startsAt}
                  zone={item.timeZone ?? zone}
                  open={
                    <button type="button" onClick={() => openItem(item, day)} />
                  }
                />
              );
            })}
          </RowList>
        </Group>
      )}
      {children}
      {jumping && (
        <JumpToDate
          day={range.day}
          choose={choose}
          close={() => setJumping(false)}
        />
      )}
    </div>
  );
}

/** One of the days to come, small: its day, who it is, what it asks and when. */
export function ComingRow({
  look,
  startsAt,
  zone,
  open,
}: {
  look: DayLook;
  startsAt: number;
  zone: string;
  open: ComponentProps<typeof ListRow>["open"];
}) {
  const { weekday, number } = dayParts(calendarDay(startsAt, zone));
  return (
    <ListRow
      data-bar={waitsOf(look)}
      lead={
        <span className="calendar-schedule__pane-lead">
          <span>
            {number}
            <small>{weekday}</small>
          </span>
          {look.sign}
        </span>
      }
      name={`${look.versus ? "vs " : ""}${look.name}`}
      meta={look.off ?? look.states?.[0]?.text}
      fact={clock(startsAt, zone)}
      open={open}
    />
  );
}

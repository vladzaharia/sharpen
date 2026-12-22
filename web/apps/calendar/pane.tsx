import { Temporal } from "@js-temporal/polyfill";
import { type ReactNode, useState } from "react";
import { Button, Group, ListRow, RowList } from "../../../packages/ui/src";
import { timeParts } from "../player/next/words";
import { calendarDay } from "./dates";
import { ModeSlab } from "./filters";
import { JumpToDate } from "./head";
import type { CalendarFilters, CalendarItem, CalendarRange } from "./model";
import { CalendarMonth } from "./month";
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
  children?: ReactNode;
}) {
  const [jumping, setJumping] = useState(false);
  const asks = items.filter((item) => item.asks && item.startsAt > now);
  return (
    <div className="cal-pane">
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
            <Button onClick={() => apply({ ...filters, mode: "asks" })}>
              All replies
            </Button>
          }
        >
          <RowList label="No reply yet" cells={{ lead: true, fact: true }}>
            {asks.slice(0, SHOWN).map((item) => {
              const day = calendarDay(item.startsAt, zone);
              const { weekday, number } = dayParts(day);
              const { time } = timeParts(item.startsAt, zone);
              return (
                <ListRow
                  key={item.key}
                  lead={
                    <span className="cal-pane__lead">
                      <span>
                        {number}
                        <small>{weekday}</small>
                      </span>
                      {item.look.sign}
                    </span>
                  }
                  name={`${item.look.versus ? "vs " : ""}${item.look.name}`}
                  meta={item.look.states?.[0]?.text}
                  fact={time}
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

import { Temporal } from "@js-temporal/polyfill";
import { type ComponentProps, type ReactNode, useState } from "react";
import {
  Button,
  DayBlock,
  Group,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import { UPCOMING } from "../../../src/copy";
import { monthOf, weekdayOf } from "../../../src/core/game-clock";
import { clock } from "../player/shared";
import { calendarDay } from "./dates";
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
import { dayNumberOn } from "./words";

const SHOWN = 4;
const AHEAD = 6;

/** Beside the days while none is open: the month, and what still waits for an answer. */
export function CalendarPane({
  range,
  byDay,
  items,
  filters,
  now,
  zone,
  choose,
  openItem,
  askAll,
  opened,
  under,
  children,
}: {
  range: CalendarRange;
  byDay: Map<string, CalendarItem[]>;
  items: CalendarItem[];
  filters: CalendarFilters;
  now: number;
  zone: string;
  choose(day: string): void;
  openItem(item: CalendarItem, day: string): void;
  /** Every plan that waits for an answer, from the day of the first. */
  askAll(day: string): void;
  /** The day of the opened row, marked in the month. */
  opened?: string;
  /** Where what the opened row touches stands, in the place of what waits. */
  under(element: HTMLElement | null): void;
  children?: ReactNode;
}) {
  const [jumping, setJumping] = useState(false);
  const asks = waiting(items, now);
  const dayOf = (item: CalendarItem) =>
    calendarDay(item.startsAt, item.timeZone ?? zone);
  const waits = filters.mode === "asks" ? [] : asks.slice(0, SHOWN);
  const rows = (some: CalendarItem[]) =>
    some.map((item) => {
      const day = dayOf(item);
      return (
        <ComingRow
          key={item.key}
          item={item.key}
          look={item.look}
          startsAt={item.startsAt}
          zone={item.timeZone ?? zone}
          on={range.day}
          open={<button type="button" onClick={() => openItem(item, day)} />}
        />
      );
    });
  // The month stands on the page itself: beside it, what follows its chosen day.
  const ahead =
    range.view === "month"
      ? [...byDay]
          .filter(([day]) => day > range.day)
          .flatMap(([, some]) => some)
          .filter((item) => item.startsAt > now && !waits.includes(item))
          .sort((a, b) => a.startsAt - b.startsAt)
          .slice(0, AHEAD)
      : [];
  return (
    <div className="calendar-schedule__pane">
      {range.view === "agenda" && (
        <Group
          name={monthOf(range.day, true)}
          action={
            <Button aria-haspopup="dialog" onClick={() => setJumping(true)}>
              Go to date
            </Button>
          }
        >
          <CalendarMonth
            small
            range={range}
            byDay={byDay}
            marked={opened}
            choose={choose}
          />
        </Group>
      )}
      <div className="calendar-schedule__under" ref={under} />
      {waits.length > 0 && (
        <Group
          className="calendar-schedule__asks"
          name="No reply yet"
          action={
            <Button onClick={() => askAll(dayOf(asks[0] as CalendarItem))}>
              All replies
            </Button>
          }
        >
          <RowList label="No reply yet" cells={{ lead: true, fact: true }}>
            {rows(waits)}
          </RowList>
        </Group>
      )}
      {ahead.length > 0 && (
        <Group className="calendar-schedule__asks" name={UPCOMING}>
          <RowList label={UPCOMING} cells={{ lead: true, fact: true }}>
            {rows(ahead)}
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
  item,
  look,
  startsAt,
  zone,
  on,
  open,
}: {
  item: string;
  look: DayLook;
  startsAt: number;
  zone: string;
  /** A day of the month the page is on. */
  on: string;
  open: ComponentProps<typeof ListRow>["open"];
}) {
  const day = calendarDay(startsAt, zone);
  return (
    <ListRow
      item={item}
      data-bar={waitsOf(look)}
      lead={
        <span className="nr-day-lead">
          <DayBlock weekday={weekdayOf(day)} date={dayNumberOn(day, on)} />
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

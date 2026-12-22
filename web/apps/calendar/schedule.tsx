import { Temporal } from "@js-temporal/polyfill";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowRight, CalendarDays, Moon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  Foot,
  Pending,
  Poster,
  Stack,
} from "../../../packages/ui/src";
import type { Search } from "../../router";
import { DetailsPlace } from "../../shell/place";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { useTourPlan } from "../../tour/context";
import { useCurrentPage } from "../../use-current-page";
import { useNamed } from "../named";
import { dayBlocks } from "./day";
import { CalendarFilter, filterCount } from "./filters";
import { FindIceMain, FindsIce, useFindIce } from "./find-ice";
import { CalendarHead } from "./head";
import { useIceOnline } from "./ice-choice";
import type {
  CalendarFilters,
  CalendarItem,
  CalendarRange,
  CalendarView,
} from "./model";
import { CalendarMonth } from "./month";
import { CalendarPane } from "./pane";
import { useCalendarReturn } from "./return";
import styles from "./schedule.css?url";
import { calendarDate, calendarSearch, calendarSelection } from "./search";
import {
  type Choices,
  calendarListing,
  calendarRows,
  categoriesFor,
  cleared,
} from "./selection";
import { useSwipe, useTurn } from "./turn";
import { OPEN_FIELDS, openAddress, openKey, weekWords } from "./words";

export type CalendarProps = Choices & {
  guild: string;
  range: CalendarRange;
  search: Search;
  timeZone: string;
  now: number;
  publicIceGuide?: boolean;
  actions?: ReactNode;
  /** Its actions hold Find ice. */
  findsIce?: boolean;
  busy?: boolean;
  unavailable?: boolean;
  notice?: ReactNode;
  /** What stands beside the days while none is open, after the month. */
  beside?: ReactNode;
  onChange: (selection: Search, teamId?: string, replace?: boolean) => void;
};
type Visible = { item: CalendarItem; day: string };

export function Calendar({
  guild,
  range,
  search,
  timeZone,
  now,
  onChange,
  actions,
  findsIce = false,
  publicIceGuide,
  busy,
  unavailable,
  notice,
  beside,
  ...choices
}: CalendarProps) {
  const { ice, teamId } = choices;
  const { day, view } = range;
  const requested = calendarSelection(search);
  const { filters, visible, byDay, window, pending, incomplete } =
    calendarListing(
      choices,
      range,
      requested,
      timeZone,
      now,
      busy,
      unavailable,
    );
  // A failed or pending feed cannot tell us which of its filters are still
  // valid. Carry the requested choices through date, view and mode changes.
  const selection =
    pending || incomplete
      ? { day, view, ...requested }
      : calendarSearch(range, filters);
  const position = useCalendarReturn(guild, teamId, requested, pending);
  const followingToday = useRef(!calendarDate(search.day));
  const previousToday = useRef(range.today);
  const replacing = useRef<string | null>(null);
  const isCurrent = useCurrentPage();
  const [filtering, setFiltering] = useState(false);
  useEffect(() => {
    if (pending || !isCurrent()) return;
    if (followingToday.current && range.today !== previousToday.current) {
      previousToday.current = range.today;
      onChange({ ...selection, day: range.today }, teamId, true);
      return;
    }
    const current = JSON.stringify(requested);
    const target = JSON.stringify(selection);
    if (current === target) replacing.current = null;
    else if (!incomplete && replacing.current !== target) {
      replacing.current = target;
      // Filling in the rest of an address leaves the plan that it names open.
      const { replyGame, replyEvent, iceTime } = search;
      onChange({ ...selection, replyGame, replyEvent, iceTime }, teamId, true);
    }
  }, [
    pending,
    incomplete,
    isCurrent,
    onChange,
    range.today,
    selection,
    requested,
    search,
    teamId,
  ]);

  function choose(next: string, to: CalendarView = view) {
    if (!calendarDate(next) || (next === day && to === view)) return;
    followingToday.current = next === range.today;
    onChange({ ...selection, day: next, view: to }, teamId);
  }
  function apply(next: CalendarFilters, team = teamId) {
    onChange(calendarSearch(range, next), team);
  }
  const week = (way: number) =>
    Temporal.PlainDate.from(day)
      .add({ days: way * 7 })
      .toString();

  const hasOptions = categoriesFor(choices).length > 0;
  const filtered =
    filters.types.length ||
    filters.rinks.length ||
    filters.teams.length ||
    filters.region;
  const showAll = filters.mode !== "all" && ice.types.length > 0;
  const connected = useIceOnline();
  const canGuide =
    publicIceGuide &&
    connected &&
    !pending &&
    !incomplete &&
    ice.types.length > 0;
  const publicRows =
    canGuide && showAll
      ? calendarRows(choices, range, { ...filters, mode: "all" }, timeZone, now)
          .visible
      : visible;
  const nextIce = canGuide
    ? publicRows.find(({ item }) => item.canPick && item.startsAt > now)?.item
    : undefined;
  const otherIce = !!(
    canGuide &&
    filtered &&
    ice.items.some((item) => item.canPick && item.startsAt > now)
  );
  useTourPlan(
    "strideIce",
    !publicIceGuide || pending
      ? undefined
      : nextIce
        ? {
            subject: nextIce.key,
            steps: [
              ...(showAll ? ["player-ice-all"] : []),
              "player-ice-filter",
              "player-ice-time",
              "player-ice-going",
            ],
          }
        : otherIce
          ? { steps: ["player-ice-filtered"], offer: false }
          : { steps: [] },
  );
  useNamed();

  const iceNotice =
    typeof ice.notice === "function" ? ice.notice(window) : ice.notice;
  const list = useRef<HTMLDivElement>(null);
  useSwipe(list, (way) => choose(week(way)));
  useTurn(list, view === "agenda" ? day : "", !pending);
  const [open, setOpen] = useOpenDay(visible);

  return (
    <FindsIce value={findsIce}>
      <div className="cal" {...position} data-open={open ? "" : undefined}>
        <Styles href={styles} />
        <CalendarHead
          range={range}
          choose={(next) => choose(next)}
          show={(next) => choose(day, next)}
          filters={filterCount(filters)}
          onFilter={hasOptions ? () => setFiltering(true) : undefined}
        >
          {actions}
        </CalendarHead>
        {(notice || iceNotice) && (
          <div className="cal-notices">
            {notice}
            {iceNotice}
          </div>
        )}
        {view === "month" && (
          <CalendarMonth
            range={range}
            byDay={byDay}
            choose={(next) => choose(next)}
          />
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the strips in it have the keys */}
        <div
          ref={list}
          className="cal-days"
          onKeyDown={(event) => {
            if (event.ctrlKey || event.altKey || event.metaKey) return;
            if (!(event.target as Element).closest(".ui-strip__press")) return;
            const way = { PageUp: -1, PageDown: 1 }[event.key];
            if (!way) return;
            event.preventDefault();
            choose(week(way));
          }}
        >
          {pending && !visible.length ? (
            <Pending />
          ) : visible.length ? (
            <Stack
              label={view === "month" ? "The day" : "Days"}
              open={open}
              onOpen={setOpen}
            >
              {dayBlocks(visible, timeZone, range.today)}
            </Stack>
          ) : (
            !incomplete && (
              <Nothing
                filtered={!!filtered || filters.mode === "asks"}
                days={view === "month" ? null : weekWords(day)}
                teams={choices.teams.length > 0}
                clear={() => apply(cleared("mine"))}
                all={
                  showAll ? () => apply({ ...filters, mode: "all" }) : undefined
                }
                next={() => choose(week(1), "agenda")}
              />
            )
          )}
        </div>
        {!open && (
          <Touches of="calendar" title="Calendar" paint="black">
            <CalendarPane
              range={range}
              byDay={byDay}
              now={now}
              zone={timeZone}
              filters={filters}
              items={choices.items}
              canShowAll={ice.types.length > 0}
              choose={(next) => choose(next)}
              apply={apply}
              openItem={(item, on) => {
                const address = openAddress(item.key);
                if (address)
                  onChange({
                    ...selection,
                    day: on,
                    [address.field]: address.id,
                  });
              }}
            >
              {beside}
            </CalendarPane>
          </Touches>
        )}
        {filtering && (
          <CalendarFilter
            filters={filters}
            choices={choices}
            range={range}
            timeZone={timeZone}
            now={now}
            apply={apply}
            close={() => setFiltering(false)}
          />
        )}
      </div>
    </FindsIce>
  );
}

/** Which day is open. It stands in the address, so a link and the way back find it. */
function useOpenDay(visible: Visible[]) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  // A booked sharpening has a page of its own and no address here.
  const [local, setLocal] = useState<string | null>(null);
  const asked = openKey(search) ?? local;
  const open = visible.some(({ item }) => item.key === asked) ? asked : null;
  function set(key: string | null) {
    if (!isCurrent()) return;
    const address = key ? openAddress(key) : null;
    setLocal(key && !address ? key : null);
    const none = Object.fromEntries(
      Object.values(OPEN_FIELDS).map((field) => [field, undefined]),
    );
    void navigate({
      to: ".",
      search: (before: Search): Search => ({
        ...before,
        ...none,
        ...(address && { [address.field]: address.id }),
      }),
      // One way back leads out of the days, however many were opened.
      replace: !!openKey(search),
      resetScroll: false,
    });
  }
  return [open, set] as const;
}

function Nothing({
  filtered,
  days,
  teams,
  clear,
  all,
  next,
}: {
  filtered: boolean;
  /** The week that has nothing, or null for one day of a month. */
  days: string | null;
  teams: boolean;
  clear(): void;
  all?(): void;
  next(): void;
}) {
  const look = useFindIce();
  const lines = filtered
    ? ["No match"]
    : !days
      ? ["Nothing on"]
      : teams
        ? ["Bye week"]
        : ["No plans", "this week"];
  return (
    <Stack label="Days" open="nothing" onOpen={() => {}}>
      <Block
        id="nothing"
        paint="steel"
        shut={{ name: "Nothing" }}
        opened={{
          sign: <Moon aria-hidden />,
          name: days ? `Nothing, ${days}` : "Nothing",
        }}
      >
        <Poster lines={lines} cap={0.2} />
        <Foot className="cal-foot">
          {filtered ? (
            <Button variant="primary" size="big" wide onClick={clear}>
              Clear filters
            </Button>
          ) : (
            look && <FindIceMain look={look} />
          )}
          <Actions>
            {all && (
              <Action
                data-tour="player-ice-all"
                sign={<CalendarDays aria-hidden />}
                onClick={all}
              >
                All events
              </Action>
            )}
            <Action sign={<ArrowRight aria-hidden />} onClick={next}>
              Next 7 days
            </Action>
            <span hidden>
              <DetailsPlace />
            </span>
          </Actions>
        </Foot>
      </Block>
    </Stack>
  );
}

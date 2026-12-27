import { Temporal } from "@js-temporal/polyfill";
import {
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pending, Stack } from "../../../packages/ui/src";
import { intoView } from "../../../packages/ui/src/in-view";
import { Slab } from "../../../packages/ui/src/slab";
import { dayOfDate } from "../../../src/core/game-clock";
import type { Search } from "../../router";
import { Failed } from "../../shell/failed";
import { useFrame } from "../../shell/frame";
import { SideInSheet, SideUnder, Touches } from "../../shell/side";
import { useMedia } from "../../shell/standing";
import { Styles } from "../../shell/styles";
import { useTourPlan } from "../../tour/context";
import { useCurrentPage } from "../../use-current-page";
import { menu } from "../device/phone";
import { useNamed } from "../named";
import { useBoardFold } from "./board-fold";
import { type DrawnLines, dayBlocks } from "./day";
import opened from "./day.css?url";
import { CalendarFilter, filterCount, filterWords } from "./filters";
import { FindsIce } from "./find-ice";
import findIce from "./find-ice.css?url";
import { CalendarHead } from "./head";
import { hoursWord, isAnyHours } from "./ice-board";
import { useIceOnline } from "./ice-choice";
import type { IceFinder } from "./ice-finder";
import { ownView } from "./kinds";
import type {
  CalendarFilters,
  CalendarItem,
  CalendarRange,
  CalendarView,
} from "./model";
import { CalendarMonth } from "./month";
import { Nothing } from "./nothing";
import { CalendarPane } from "./pane";
import { HoldReturn, leftFrom, useCalendarReturn } from "./return";
import styles from "./schedule.css?url";
import { calendarDate, calendarSearch, calendarSelection } from "./search";
import {
  type Choices,
  calendarListing,
  calendarRows,
  categoriesFor,
  cleared,
  clearedFrom,
} from "./selection";
import { StaffSwitch, staffCount } from "./staff-switch";
import { dayKey, useRise, useSwipe, useTurn } from "./turn";
import { type Mark, WeekBoard } from "./week-board";
import weekBoard from "./week-board.css?url";
import { boardDay, boardDays, planId, planMark } from "./week-marks";
import {
  dayKept,
  dayStep,
  openAddress,
  openDepth,
  openFields,
  openKey,
  openMark,
  weekWords,
} from "./words";

export type CalendarProps = Choices & {
  guild: string;
  range: CalendarRange;
  search: Search;
  timeZone: string;
  now: number;
  publicIceGuide?: boolean;
  /** Lists only the ice that a person can make, while it is on. */
  finder?: IceFinder;
  /** The club has public ice: the choice of what to show has its place before the feed answers. */
  icy?: boolean;
  /** What a team's staff add here. With it the page is theirs, and so is the choice. */
  actions?: ReactNode;
  busy?: boolean;
  unavailable?: boolean;
  notice?: ReactNode;
  /** The plans could not be read. It takes the days' place while there is nothing else to show. */
  failed?: ReactNode;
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
  finder,
  icy,
  actions,
  publicIceGuide,
  busy,
  unavailable,
  notice,
  failed,
  beside: besides,
  ...choices
}: CalendarProps) {
  const { ice, teamId } = choices;
  const { day, view } = range;
  const requested = calendarSelection(search);
  const listing = calendarListing(
    choices,
    range,
    requested,
    timeZone,
    now,
    busy,
    unavailable,
    openKey(search),
  );
  const { filters, window, incomplete } = listing;
  const finds = finder?.on ? finder : undefined;
  const { visible, byDay } = finds ?? listing;
  const pending = finds ? finds.pending : listing.pending;
  // Nothing at all could be read: the page is that, with neither a week nor a month of nothing.
  const broken = finds?.broken;
  const lost = !!broken || (!!failed && !finds && !pending && !visible.length);
  const beside = besides;
  // Find ice stays on while its days and filters change.
  const kept: Search = finds ? { preference: "ice" } : {};
  // A failed or pending feed cannot tell us which of its filters are still
  // valid. Carry the requested choices through date, view and mode changes.
  const selection =
    listing.pending || incomplete
      ? { day, view, ...requested }
      : calendarSearch(range, filters);
  const { hold, position } = useCalendarReturn(
    guild,
    teamId,
    requested,
    pending,
  );
  const followingToday = useRef(!calendarDate(search.day));
  const previousToday = useRef(range.today);
  const replacing = useRef<string | null>(null);
  const isCurrent = useCurrentPage();
  const days = boardDays(day);
  const [filtering, setFiltering] = useState(false);
  const drawn = useRef<DrawnLines>(new Map()).current;
  useEffect(() => {
    if (listing.pending || !isCurrent()) return;
    if (followingToday.current && range.today !== previousToday.current) {
      previousToday.current = range.today;
      const open = { ...openFields(search), side: search.side };
      onChange(
        { ...selection, ...kept, day: range.today, ...open },
        teamId,
        true,
      );
      return;
    }
    const current = JSON.stringify(requested);
    const target = JSON.stringify(selection);
    if (current === target) replacing.current = null;
    else if (!incomplete && replacing.current !== target) {
      replacing.current = target;
      // Filling in the rest of an address leaves the plan and the side that it names open.
      const open = { ...openFields(search), side: search.side };
      onChange({ ...selection, ...kept, ...open }, teamId, true);
    }
  }, [
    listing.pending,
    kept,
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
    onChange({ ...selection, ...kept, day: next, view: to }, teamId);
  }
  function apply(next: CalendarFilters, team = teamId) {
    // Another list than the one that is on leaves Find ice.
    const stays = next.mode === filters.mode ? kept : {};
    onChange({ ...calendarSearch(range, next), ...stays }, team);
  }
  const leave = (mode = filters.mode) =>
    onChange(calendarSearch(range, { ...filters, mode }), teamId);
  const move = (days: number) =>
    Temporal.PlainDate.from(day).add({ days }).toString();
  const turn = (way: number) => choose(move(way * dayStep(view)));

  // Ice has no teams and no plans of its own to choose from.
  const options: Choices = finds ? { items: [], teams: [], ice } : choices;
  const hasOptions = !finds?.shut && categoriesFor(options).length > 0;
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
              ...(showAll && finder?.can ? ["player-ice-all"] : []),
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

  const iceNotice = finds
    ? finds.hasNotices && finds.notices
    : typeof ice.notice === "function"
      ? ice.notice(window)
      : ice.notice;
  const list = useRef<HTMLDivElement>(null);
  // One day of the week, chosen on the board. Another week starts whole.
  const week = `${view} ${day} ${finds ? "ice" : filters.mode}`;
  const [picked, setPicked] = useState({ week, day: "" });
  const only = picked.week === week ? picked.day : "";
  const setOnly = (next: string) => setPicked({ week, day: next });
  const shown = only ? visible.filter(({ day }) => day === only) : visible;
  useSwipe(list, turn);
  useTurn(list, view === "agenda" ? day : "", !pending);
  useRise(list, view === "month" ? day : only);
  const [open, setOpen, openPlan] = useOpenDay(visible);
  useBoardFold(
    position.ref,
    open,
    `${week} ${only} ${pending} ${!shown.length}`,
  );
  // Narrower than this, the month would squeeze the days: its button opens it.
  const monthBeside = useMedia("(min-width: 80em)");
  const { pane } = useFrame();
  // What the opened row touches stands under the month, which stays.
  const [under, setUnder] = useState<HTMLElement | null>(null);
  const openedDay = visible.find(({ item }) => item.key === open)?.day;
  // One side at a time: what is opened takes the filter's place.
  useEffect(() => {
    if (open) setFiltering(false);
  }, [open]);
  const board = days.map((on) =>
    boardDay(
      on,
      range.today,
      finds
        ? finds.marks(on)
        : visible.flatMap(({ item, day }) =>
            // Last night's game that is still on is on today's row.
            day === on || (on === days[0] && day < on)
              ? [planMark(item, on, timeZone, finder?.trips.get(planId(item)))]
              : [],
          ),
    ),
  );
  function chooseMark({ key }: Mark) {
    if (finds?.late(key)) finds.any();
    const on = visible.find(({ item }) => item.key === key)?.day;
    if (only) setOnly(dayKept(only, on));
    if (key !== open) return setOpen(key);
    // The list brings what opens into view. What is open already, this does.
    const item = list.current?.querySelector<HTMLElement>('[data-form="open"]');
    const head = item?.querySelector<HTMLElement>(".ui-strip");
    if (item && head) intoView(head, item);
  }
  function chooseDay(next: string) {
    if (next === only) return setOnly("");
    setOnly(next);
    if (open && !visible.some((v) => v.item.key === open && v.day === next))
      setOpen(null);
  }
  // A reader who comes back is put where they were, not at the plan's head.
  const [left] = useState(leftFrom);
  const asked = openKey(search);
  const gone =
    asked?.startsWith("ice-") &&
    !pending &&
    !incomplete &&
    !ice.items.some(({ key }) => key === asked);

  // Find ice lists what a person can make; a link may name a session past that.
  const unfit =
    asked?.startsWith("ice-") &&
    !!finds &&
    !pending &&
    !gone &&
    !visible.some(({ item }) => item.key === asked);

  const hasBoard = view === "agenda" && !finds?.shut && !lost;

  return (
    <FindsIce value={!!finder?.can && ice.types.length > 0}>
      <SideInSheet value={!monthBeside && !beside}>
        <div
          className="calendar-schedule"
          {...position}
          data-open={open ? "" : undefined}
          // The week stays only over something that passes under it.
          data-board={hasBoard && shown.length > 0 ? "" : undefined}
          data-lost={lost ? "" : undefined}
        >
          <Styles href={styles} />
          <Styles href={opened} />
          <Styles href={weekBoard} />
          {finds && <Styles href={findIce} />}
          <div className="calendar-schedule__top">
            <CalendarHead
              range={range}
              byDay={byDay}
              every={!!finds}
              beside={(monthBeside || !!beside) && !!pane}
              choose={(next) => choose(next)}
              show={(next) => choose(day, next)}
              filters={
                finds
                  ? finds.narrows
                  : actions
                    ? staffCount(filters)
                    : filterCount(filters)
              }
              set={filterWords(filters, options, teamId, finds && menu.ice)}
              onFilter={hasOptions ? () => setFiltering(true) : undefined}
              tour={
                nextIce
                  ? "player-ice-filter"
                  : otherIce
                    ? "player-ice-filtered"
                    : undefined
              }
              action={actions}
              slab={
                actions ? (
                  <StaffSwitch filters={filters} apply={apply} />
                ) : ice.types.length > 0 ||
                  finds ||
                  (icy && (ice.busy || ice.unavailable === true)) ? (
                  <Slab
                    views
                    label="Show"
                    options={[
                      { value: "mine", label: "My plans" },
                      { value: "all", label: "All events" },
                      ...(finder?.can || finds
                        ? [
                            {
                              value: "ice" as const,
                              label:
                                nextIce && showAll ? (
                                  <span data-tour="player-ice-all">
                                    {menu.ice}
                                  </span>
                                ) : (
                                  menu.ice
                                ),
                            },
                          ]
                        : []),
                    ]}
                    value={finds ? "ice" : ownView(filters.mode)}
                    onChange={(next) =>
                      next === "ice" ? finder?.look() : leave(next)
                    }
                  />
                ) : undefined
              }
              hours={
                finds && !finds.shut
                  ? {
                      word: finds.trip ? "Trip" : hoursWord(finds.hours.value),
                      set: finds.trip || !isAnyHours(finds.hours.value),
                      ask: finds.ask,
                    }
                  : undefined
              }
            />
            {hasBoard && (
              <WeekBoard
                days={board}
                hours={finds?.hours}
                chosen={open}
                day={only || null}
                choose={chooseMark}
                chooseDay={chooseDay}
              />
            )}
          </div>
          {!lost && (notice || iceNotice || gone || unfit) && (
            <div className="calendar-schedule__notices">
              {notice}
              {iceNotice}
              {gone && <p role="status">That session is no longer listed</p>}
              {unfit && <p role="status">That session doesn’t fit</p>}
            </div>
          )}
          {broken ? (
            <Failed
              under
              scene="unread"
              what="ice times"
              error={undefined}
              retry={broken}
            />
          ) : (
            lost && failed
          )}
          {view === "month" && !lost && (
            <CalendarMonth
              range={range}
              byDay={byDay}
              every={!!finds}
              choose={(next) => choose(next)}
            />
          )}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the strips in it have the keys */}
          <div
            ref={list}
            className="calendar-schedule__days calendar-schedule__rows"
            onKeyDown={(event) => dayKey(event, turn)}
          >
            <SideUnder value={monthBeside || beside ? under : null}>
              {pending && !visible.length ? (
                <Pending />
              ) : shown.length ? (
                <HoldReturn value={hold}>
                  <Stack
                    label={
                      view === "month" ? dayOfDate(day, range.today) : "Days"
                    }
                    open={open}
                    onOpen={setOpen}
                    shuts
                    steady
                    inView={{ ready: !pending, left }}
                  >
                    {dayBlocks(
                      shown,
                      timeZone,
                      range.today,
                      open,
                      nextIce?.key,
                      drawn,
                    )}
                  </Stack>
                </HoldReturn>
              ) : only && visible.length ? (
                <Nothing
                  days={dayOfDate(only, range.today)}
                  week={() => setOnly("")}
                />
              ) : finds ? (
                finds.none({
                  clear: () => {
                    finds.setRole("all");
                    apply(cleared(filters.mode));
                  },
                  next: () => choose(move(7), "agenda"),
                  today: () => choose(range.today),
                  leave: () => leave("mine"),
                })
              ) : (
                !incomplete && (
                  <Nothing
                    days={
                      view === "month"
                        ? dayOfDate(day, range.today)
                        : weekWords(day, range.today)
                    }
                    line={
                      filtered || filters.mode === "asks"
                        ? "No match"
                        : undefined
                    }
                    low={view === "month"}
                    clear={
                      filtered || filters.mode === "asks"
                        ? () => apply(clearedFrom(filters, !!filtered))
                        : undefined
                    }
                    all={
                      showAll
                        ? () => apply({ ...filters, mode: "all" })
                        : undefined
                    }
                    next={() => choose(move(7), "agenda")}
                  />
                )
              )}
            </SideUnder>
          </div>
          {(monthBeside || beside) && (
            <Touches
              of="calendar"
              title="Calendar"
              paint="black"
              beside
              waiting={pending && !visible.length}
            >
              {!lost && (
                <CalendarPane
                  range={range}
                  byDay={byDay}
                  now={now}
                  zone={timeZone}
                  filters={filters}
                  items={choices.items}
                  opened={openedDay}
                  every={!!finds}
                  under={setUnder}
                  choose={(next) => choose(next)}
                  openItem={(item, on) => {
                    if (!openAddress(item.key)) return;
                    followingToday.current = on === range.today;
                    if (only) setOnly(dayKept(only, on));
                    openPlan(item.key, { ...selection, ...kept, day: on });
                  }}
                  askAll={(on) => {
                    followingToday.current = on === range.today;
                    onChange(
                      calendarSearch({ ...range, day: on }, cleared("asks")),
                      teamId,
                    );
                  }}
                >
                  {beside}
                </CalendarPane>
              )}
            </Touches>
          )}
          {filtering && (
            <CalendarFilter
              filters={filters}
              choices={options}
              range={range}
              timeZone={timeZone}
              now={now}
              apply={apply}
              close={() => setFiltering(false)}
              finder={finds}
            />
          )}
          {finder?.tasks(choose)}
        </div>
      </SideInSheet>
    </FindsIce>
  );
}

/** Which day is open. It stands in the address, so a link and the way back find it. */
function useOpenDay(visible: Visible[]) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const router = useRouter();
  const { state } = useLocation();
  const isCurrent = useCurrentPage();
  // A booked sharpening has a page of its own and no address here.
  const [local, setLocal] = useState<string | null>(null);
  const asked = openKey(search) ?? local;
  const open = visible.some(({ item }) => item.key === asked) ? asked : null;
  function set(key: string | null, more?: Search) {
    if (!isCurrent()) return;
    const address = key ? openAddress(key) : null;
    setLocal(key && !address ? key : null);
    const shown = !!openKey(search);
    if (!address && !shown) return;
    // Closing goes back over what opening added. A plan that came with the
    // address has nothing under it, so its entry is replaced.
    const depth = openDepth(state);
    if (!key && depth) return router.history.go(-depth);
    void navigate({
      to: ".",
      search: (before: Search): Search => ({
        ...before,
        ...more,
        ...openFields({}),
        ...(address && { [address.field]: address.id }),
      }),
      state: (prev) => ({
        ...prev,
        pageDetail: address ? openMark(prev, address.field, shown) : undefined,
      }),
      replace: shown,
      resetScroll: false,
    });
  }
  return [open, (key: string | null) => set(key), set] as const;
}

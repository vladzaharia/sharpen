import { Temporal } from "@js-temporal/polyfill";
import { CalendarX, Clock, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Actions,
  Button,
  IconButton,
  Pending,
  Stack,
} from "../../../packages/ui/src";
import { intoView } from "../../../packages/ui/src/in-view";
import { Slab } from "../../../packages/ui/src/slab";
import { DetailsPlace } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { usePageDetail } from "../../use-page-search";
import { fittingRoles, type IceSearch } from "../device/ice-trips";
import {
  type IcePeriod,
  type Interval,
  initialPeriod,
  periodBounds,
} from "../device/ice-window";
import { PreferenceSheet } from "../device/phone";
import { calendarDay } from "./dates";
import { dayBlocks } from "./day";
import opened from "./day.css?url";
import styles from "./find-ice.css?url";
import {
  anyHours,
  hourOf,
  hoursWord,
  inPeriod,
  isAnyHours,
  tripFits,
} from "./ice-board";
import { type BoardDay, IceBoard, type Mark } from "./ice-board-view";
import { IceDay, iceLook, signOf } from "./ice-day";
import { IceHoursTask } from "./ice-hours";
import { iceCoverage, iceLabels, iceVenue } from "./ice-listings";
import { IceShut, NextDays, NoIce } from "./ice-none";
import { IceRefine } from "./ice-refine";
import { type Source, useIceSearch } from "./ice-search";
import { IceGap } from "./ice-trouble";
import type { CalendarItem } from "./model";
import schedule from "./schedule.css?url";
import { Trouble } from "./trouble";

const WHEN = [
  { value: "today", label: "Today" },
  { value: "tomorrow", label: "Tomorrow" },
  { value: "week", label: "7 days" },
] as const;

/** The days of the board: a week from today, or from the first day of a later trip. */
function boardDays(at: number, zone: string, trip?: Interval) {
  const today = calendarDay(Math.floor(at / 1000), zone);
  const last = trip && calendarDay(Math.floor((trip.end - 1) / 1000), zone);
  const week = (from: string) =>
    Array.from({ length: 7 }, (_, days) =>
      Temporal.PlainDate.from(from).add({ days }).toString(),
    );
  const days = week(today);
  if (!trip || !last || days.includes(last)) return days;
  const later = week(calendarDay(Math.floor(trip.start / 1000), zone));
  return later.includes(last) ? later : [...later, last];
}
const midnight = (day: string, zone: string, days = 0) =>
  Temporal.PlainDate.from(day).add({ days }).toZonedDateTime(zone)
    .epochMilliseconds;

const word = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(
    new Date(`${day}T12:00Z`),
  );
const clock = (seconds: number, zone: string) =>
  new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  }).format(seconds * 1000);

/** Every skate of the week that a person can get to and be home from. */
export function FindIcePage({
  search,
  plans,
  ...source
}: Source & {
  search: IceSearch;
  /** What stands in the calendar already, with its signs. */
  plans: CalendarItem[];
}) {
  const { agenda, snapshot, phone } = source;
  const { zone } = agenda;
  const { at, to } = snapshot;
  const detail = usePageDetail("preference");
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Today is only the day the calendar opens on: the board starts whole.
  const [period, setPeriod] = useState<IcePeriod>(() => {
    const first = initialPeriod(at, to, zone, search.day);
    return first === "today" ? "week" : first;
  });
  const [hours, setHours] = useState(anyHours);
  const [filter, setFilter] = useState(search);
  const [chosen, setChosen] = useState<string | null>();
  const [taken, setTaken] = useState<string>();
  const [task, setTask] = useState<"hours" | "filter" | null>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const trip = typeof period === "object" ? period : undefined;
  const days = useMemo(() => boardDays(at, zone, trip), [at, zone, trip]);
  const window = useMemo(
    () => ({
      start: Math.max(at, midnight(days[0] as string, zone)),
      end: Math.min(to, midnight(days.at(-1) as string, zone, 1)),
    }),
    [at, to, days, zone],
  );
  const found = useIceSearch(source, window, taken);
  const { ice, now, busy } = found;
  const bounds = periodBounds(period, at, to, zone);
  const dayOf = (ms: number) => calendarDay(Math.floor(ms / 1000), zone);

  const skates = (found.pending ? [] : found.skates).flatMap((skate) => {
    if (filter.rinks.length && !filter.rinks.includes(skate.session.rinkId))
      return [];
    const day = dayOf(skate.plan.start);
    const doors = (range: { start: number; end: number }) => ({
      leave: hourOf(day, range.start, zone),
      home: hourOf(day, range.end, zone),
    });
    const options = skate.own
      ? skate.options
      : skate.options.filter(({ range }) => range.start >= now * 1000);
    const rolesFrom = (list: typeof options) =>
      fittingRoles(
        skate.session,
        list,
        skate.own ? undefined : busy,
        filter.choice,
      );
    // Each role has its own trip, so only the ones inside the hours are offered.
    const inHours = rolesFrom(
      options.filter(
        ({ range }) =>
          inPeriod(range, skate.plan.start, bounds, !!trip) &&
          (!!trip || tripFits(day, doors(range), hours)),
      ),
    );
    const fit = inHours ?? rolesFrom(options);
    if (!fit?.trips.length) return [];
    const role =
      fit.trips.find(({ role }) => role === fit.session.defaultAs) ??
      fit.trips[0];
    if (!role) return [];
    const { range } = role;
    const door = doors(range);
    const fits = !!inHours;
    return [
      {
        ...door,
        fits,
        own: skate.own,
        day,
        range,
        session: fit.session,
        key: `ice-${skate.session.key}`,
      },
    ];
  });
  const fitting = skates.filter(({ fits }) => fits);
  const first = fitting[0]?.key ?? null;
  const open =
    chosen === null || fitting.some(({ key }) => key === chosen)
      ? (chosen ?? null)
      : first;
  const visible = fitting.map(({ session, range, key, day }) => ({
    day,
    item: {
      key,
      kind: session.kind,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      rinkId: session.rinkId,
      canPick: true,
      look: iceLook(session, now, zone),
      body: (
        <IceDay
          session={session}
          now={now}
          timeZone={zone}
          serverClock={ice?.serverClock}
          found={{
            trip: { leave: range.start / 1000, back: range.end / 1000 },
            onDone: () => {
              setChosen(key);
              setTaken(session.key);
            },
          }}
        />
      ),
    } satisfies CalendarItem,
  }));

  const signs = new Map(plans.map((plan) => [plan.startsAt, plan.look]));
  const board: BoardDay[] = days.map((day) => ({
    day,
    weekday: word(day, { weekday: "short" }),
    date: Number(day.slice(8)),
    marks: [
      ...snapshot.plans.flatMap((plan): Mark[] => {
        const look = signs.get(plan.start / 1000);
        if (dayOf(plan.start) !== day || plan.cancelled) return [];
        // A skate that was picked here has its plate already.
        if (
          skates.some((s) => s.own && s.session.startsAt * 1000 === plan.start)
        )
          return [];
        return [
          {
            key: plan.id,
            label: `${plan.title}, ${word(day, { weekday: "short", day: "numeric" })}, ${clock(plan.start / 1000, zone)}`,
            sign: look?.sign ?? <CalendarX aria-hidden />,
            from: hourOf(day, plan.leave ?? plan.start, zone),
            to: hourOf(day, plan.back ?? plan.end, zone),
          },
        ];
      }),
      ...skates.flatMap((skate): Mark[] => {
        if (skate.day !== day) return [];
        const { session } = skate;
        return [
          {
            key: skate.key,
            label: `${iceLabels(session).title}, ${word(day, { weekday: "short", day: "numeric" })}, ${clock(session.startsAt, zone)}, ${iceVenue(session).rink}`,
            sign: signOf(session, 17),
            from: skate.leave,
            to: skate.home,
            taken: skate.own && session.key === taken,
            skate: {
              paint: iceLook(session, now, zone).paint,
              start: hourOf(day, session.startsAt * 1000, zone),
              end: hourOf(day, session.endsAt * 1000, zone),
              late: !skate.fits,
            },
          },
        ];
      }),
    ],
  }));

  function choose(mark: Mark) {
    if (mark.skate?.late) {
      setHours(anyHours);
      if (period !== "week") setPeriod("week");
    }
    setChosen(mark.key);
    // The list brings what opens into view. What is open already, this does.
    if (mark.key !== open) return;
    const item = list.current?.querySelector<HTMLElement>('[data-form="open"]');
    const head = item?.querySelector<HTMLElement>(".ui-strip");
    if (item && head) intoView(head, item);
  }

  const narrows =
    Number(filter.choice !== "all") + Number(filter.rinks.length > 0);
  const failed = found.failed && !found.skates.length;
  const coverage =
    ice?.status === "available" && !failed
      ? iceCoverage(ice, {
          from: found.dates.from,
          to: found.dates.to,
          types:
            filter.choice === "all"
              ? ice.types
              : [filter.choice === "stick-puck" ? filter.choice : "drop-in"],
          rinks: filter.rinks,
          mode: "all",
        })
      : null;
  const shut = ice?.status === "off" || ice?.status === "unconfigured";
  const empty = shut || failed || (!found.pending && !visible.length);
  const head = (
    <header className="calendar-schedule__head calendar-find-ice__head">
      <div className="calendar-find-ice__title">
        <h1 ref={heading} tabIndex={-1}>
          Find ice
        </h1>
        {!shut && (
          <Button aria-haspopup="dialog" onClick={() => setTask("hours")}>
            <Clock size={18} aria-hidden />
            {trip ? "Trip" : hoursWord(hours)}
          </Button>
        )}
        <IconButton
          className="calendar-find-ice__close"
          label="Close"
          onClick={detail.close}
        >
          <X aria-hidden />
        </IconButton>
      </div>
      {!shut && (
        <div className="calendar-schedule__head-tools">
          <Slab
            views
            label="When"
            options={[...WHEN]}
            value={(trip ? "" : period) as "week"}
            onChange={(next) => {
              setPeriod(next);
              setChosen(undefined);
            }}
          />
          {ice && ice.types.length > 0 && (
            <span className="calendar-schedule__head-filter">
              <IconButton
                label={narrows ? `Filters, ${narrows}` : "Filters"}
                aria-haspopup="dialog"
                onClick={() => setTask("filter")}
              >
                <SlidersHorizontal aria-hidden />
              </IconButton>
              {narrows > 0 && <b aria-hidden>{narrows}</b>}
            </span>
          )}
        </div>
      )}
      {!shut && ice && (
        <IceBoard
          days={board}
          count={found.pending ? null : fitting.length}
          hours={hours}
          chosen={open}
          setHours={(next) => {
            setHours(next);
            if (trip) setPeriod("week");
          }}
          choose={choose}
        />
      )}
    </header>
  );
  const again = (
    <Actions>
      <span hidden>
        <DetailsPlace />
      </span>
    </Actions>
  );
  const none = () => {
    if (narrows > 0)
      return (
        <NoIce lines={["No match"]} name="Nothing you can make">
          <Button
            variant="primary"
            size="big"
            wide
            onClick={() => setFilter({ ...filter, choice: "all", rinks: [] })}
          >
            Clear filters
          </Button>
          {again}
        </NoIce>
      );
    const open = isAnyHours(hours) && !trip;
    const week = open && period !== "week";
    return (
      <NoIce
        lines={
          period === "today" && open
            ? ["No ice", "left today"]
            : period === "tomorrow" && open
              ? ["No ice", "tomorrow"]
              : ["No ice", open ? "this week" : "then"]
        }
        name="Nothing you can make"
      >
        {(week || !open) && (
          <Button
            variant="primary"
            size="big"
            wide
            onClick={() => {
              if (week || trip) setPeriod("week");
              setHours(anyHours);
            }}
          >
            {week ? "Next 7 days" : "Any time"}
          </Button>
        )}
        {again}
      </NoIce>
    );
  };
  return (
    <div className="calendar-schedule calendar-find-ice">
      <Styles href={schedule} />
      <Styles href={opened} />
      <Styles href={styles} />
      {head}
      {shut ? (
        <div className="calendar-schedule__days">
          <IceShut off={ice?.status === "off"} close={detail.close} />
        </div>
      ) : (
        <>
          {(found.unchecked || coverage || !!snapshot.incomplete?.length) && (
            <div className="calendar-schedule__notices">
              {coverage && <IceGap coverage={coverage} />}
              {found.unchecked && (
                <Trouble
                  failed
                  sign={<CalendarX aria-hidden />}
                  action={
                    <button
                      type="button"
                      className="calendar-schedule__trouble-link"
                      onClick={found.checkAgain}
                    >
                      Try again
                    </button>
                  }
                >
                  Couldn’t check your calendars
                </Trouble>
              )}
              {!!snapshot.incomplete?.length && (
                <Trouble>Some plans couldn’t be refreshed</Trouble>
              )}
            </div>
          )}
          <div ref={list} className="calendar-schedule__days">
            {failed ? (
              <NoIce lines={["No rink", "times"]} name="Couldn’t refresh">
                <Button
                  variant="primary"
                  size="big"
                  wide
                  onClick={found.refetch}
                >
                  Try again
                </Button>
                {again}
              </NoIce>
            ) : found.pending ? (
              <Pending />
            ) : visible.length ? (
              <Stack
                label="Ice"
                open={open}
                onOpen={setChosen}
                // Only what was chosen, not what stands open by itself.
                inView={{ ready: chosen === open }}
              >
                {dayBlocks(visible, zone, dayOf(now * 1000), open)}
              </Stack>
            ) : (
              none()
            )}
          </div>
        </>
      )}
      {empty && <NextDays plans={plans} now={now} zone={zone} />}
      {task === "hours" && (
        <IceHoursTask
          hours={hours}
          trip={trip}
          at={at}
          to={to}
          zone={zone}
          onHours={(next) => {
            setHours(next);
            if (trip) setPeriod("week");
          }}
          onTrip={setPeriod}
          travel={() => {
            setTask(null);
            detail.open("ice.times");
          }}
          close={() => setTask(null)}
        />
      )}
      {task === "filter" && ice && (
        <IceRefine
          ice={ice}
          filter={filter}
          narrowed={narrows > 0}
          change={setFilter}
          close={() => setTask(null)}
        />
      )}
      {detail.value === "ice.times" && (
        <PreferenceSheet
          phone={phone}
          page="times"
          close={() => detail.back("ice")}
        />
      )}
    </div>
  );
}

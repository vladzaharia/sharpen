import { CalendarX } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Actions, Button } from "../../../packages/ui/src";
import { monthOf } from "../../../src/core/game-clock";
import { DetailsPlace } from "../../shell/place";
import { Failure } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { tabletMedia } from "../../use-tablet-up";
import { useWorkspace } from "../../workspace";
import {
  calendarIce,
  fittingRoles,
  type IceChoice,
  type IceSearch,
} from "../device/ice-trips";
import type { Interval } from "../device/ice-window";
import { PreferenceSheet } from "../device/phone";
import { usePhone } from "../device/phone-state";
import { usePlayerIdentity } from "../player/app";
import { calendarDay } from "./dates";
import {
  anyHours,
  beyondWords,
  hourOf,
  type IceHours,
  inPeriod,
  isAnyHours,
  knowsDays,
  onBoard,
  searchPeriod,
  tripFits,
} from "./ice-board";
import { IceDay, iceLook, signOf } from "./ice-day";
import { IceHoursTask } from "./ice-hours";
import { iceCoverage, iceLabels, iceVenue } from "./ice-listings";
import { IceShut, NoIce } from "./ice-none";
import { saidTrip, skateTrip, useIceSearch } from "./ice-search";
import { IceGap } from "./ice-trouble";
import type {
  CalendarFilters,
  CalendarIce,
  CalendarItem,
  CalendarRange,
} from "./model";
import { Trouble } from "./trouble";
import type { BoardHours, Mark } from "./week-board";
import { boardDays, markLabel, planId, tripBoard } from "./week-marks";
import { openFields } from "./words";

export type IceRole = "all" | "skater" | "goalie";
export type IceFinder = ReturnType<typeof useIceFinder>;

/** The calendar's ice that a person can get to and be home from, when Find ice is on. */
export function useIceFinder({
  range,
  filters,
  ice: listed,
  plans,
}: {
  range: CalendarRange;
  filters: CalendarFilters;
  ice: CalendarIce;
  /** What stands in the calendar already, with its signs. */
  plans: CalendarItem[];
}) {
  const { guild } = useWorkspace();
  const phone = usePhone();
  const reader = usePlayerIdentity().data?.kind;
  const detail = usePageDetail("preference");
  const [hours, setHours] = useState(anyHours);
  // A trip holds on the board that it was chosen for, and is dropped with it.
  const [held, setTrip] = useState<Interval & { board: string }>();
  const [role, setRole] = useState<IceRole>("all");
  const [taken, setTaken] = useState<string>();
  const [asking, setAsking] = useState(false);

  const can = !!phone && !phone.unavailable;
  // A link to Find ice keeps its place in the switch when plans can't be read, and says so.
  const on = !!phone && detail.value?.split(".")[0] === "ice";
  const { agenda, snapshot } = phone ?? {};
  const source =
    on && agenda && snapshot && agenda.guild === guild
      ? { phone, agenda, snapshot }
      : undefined;
  const zone = agenda?.zone ?? "UTC";
  const { day: first, view, from, to: until } = range;
  const trip = held?.board === first ? held : undefined;
  const month = view === "month";
  const days = useMemo(
    () => (month ? [from, until] : boardDays(first)),
    [month, from, until, first],
  );
  const { at = 0, to = 0 } = snapshot ?? {};
  const window = useMemo(
    () => searchPeriod(days, zone, { at, to }, trip),
    [at, to, days, zone, trip],
  );
  // Days gone by and days past what the phone knows have no ice to look for.
  const inside = knowsDays(days, zone, { at, to });
  const found = useIceSearch(inside ? source : undefined, window, taken);
  const { ice, now, busy } = found;
  const bounds = trip ?? window;
  const dayOf = (ms: number) => calendarDay(Math.floor(ms / 1000), zone);
  const chosen = (of: CalendarFilters, as: IceRole): IceSearch => {
    const search = calendarIce(first, of, listed);
    const choice: IceChoice =
      as === "all" || search.choice === "stick-puck" ? search.choice : as;
    return { ...search, choice };
  };
  const filter = chosen(filters, role);

  const look = (of: IceSearch) =>
    (found.pending ? [] : found.skates).flatMap((skate) => {
      if (of.rinks.length && !of.rinks.includes(skate.session.rinkId))
        return [];
      const day = dayOf(skate.plan.start);
      if (!trip && !onBoard(day, days)) return [];
      const doors = (range: Interval) => ({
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
          of.choice,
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
      const said = fit?.trips.length ? saidTrip(fit) : undefined;
      if (!fit || !said) return [];
      return [
        {
          ...doors(said.range),
          fits: !!inHours,
          own: skate.own,
          day,
          range: said.range,
          session: fit.session,
          trip: skateTrip(fit),
          key: `ice-${skate.session.key}`,
        },
      ];
    });
  // The list is made again only for what it reads, not for every render of the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `look` and `filter` are made on each render from these.
  const { skates, fitting, listing, byDay } = useMemo(() => {
    const skates = look(filter);
    const fitting = skates.filter(({ fits }) => fits);
    const listing = fitting.map(({ session, trip, key, day }) => ({
      day,
      item: {
        key,
        kind: session.kind,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        rinkId: session.rinkId,
        canPick: true,
        look: iceLook(session, now, zone, reader),
        body: (
          <IceDay
            session={session}
            now={now}
            timeZone={zone}
            serverClock={ice?.serverClock}
            found={{
              // biome-ignore lint/style/noNonNullAssertion: a skate is listed only with a said trip.
              trip: trip!,
              onDone: () => setTaken(session.key),
            }}
          />
        ),
      } satisfies CalendarItem,
    }));
    const byDay = new Map<string, CalendarItem[]>();
    for (const { day, item } of listing)
      byDay.set(day, [...(byDay.get(day) ?? []), item]);
    return { skates, fitting, listing, byDay };
  }, [
    JSON.stringify(filter),
    found.pending,
    found.skates,
    trip,
    days,
    zone,
    now,
    busy,
    hours,
    bounds,
    reader,
    ice?.serverClock,
  ]);

  const signs = new Map(plans.map((plan) => [planId(plan), plan.look]));
  // Found once, not by looking through every skate for every plan.
  const picked = new Set(
    skates.flatMap((s) => (s.own ? [s.session.startsAt * 1000] : [])),
  );
  /** What the board says: my own plans block the time, and ice is a plate in its trip. */
  const marksOf = (day: string): Mark[] => [
    ...(snapshot?.plans ?? []).flatMap((plan): Mark[] => {
      if (dayOf(plan.start) !== day || plan.cancelled) return [];
      // A skate that was picked here has its plate already.
      if (picked.has(plan.start)) return [];
      return [
        {
          key: plan.id,
          label: markLabel(plan.title, plan.start / 1000, zone),
          sign: signs.get(plan.id)?.sign ?? <CalendarX aria-hidden />,
          from: hourOf(day, plan.leave ?? plan.start, zone),
          to: hourOf(day, plan.back ?? plan.end, zone),
        },
      ];
    }),
    ...skates.flatMap((skate): Mark[] => {
      if (skate.day !== day) return [];
      const { session, fits } = skate;
      return [
        {
          key: skate.key,
          label: [
            markLabel(iceLabels(session).title, session.startsAt, zone),
            iceVenue(session).rink,
            // What the plate's paint says, in words.
            ...(skate.own ? ["you’re in"] : fits ? ["you can make it"] : []),
          ].join(", "),
          sign: signOf(session, 17),
          from: skate.leave,
          to: skate.home,
          taken: skate.own && session.key === taken,
          plate: {
            paint: fits ? iceLook(session, now, zone).paint : "steel",
            start: hourOf(day, session.startsAt * 1000, zone),
            end: hourOf(day, session.endsAt * 1000, zone),
            fits,
          },
        },
      ];
    }),
  ];

  // The seven days of the board, kept while nothing that they show has changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `marksOf` reads these; the plans give it their signs.
  const kept = useMemo(
    () => new Map(boardDays(first).map((day) => [day, marksOf(day)])),
    [
      first,
      skates,
      snapshot,
      taken,
      zone,
      plans.map((plan) => `${plan.key} ${plan.startsAt}`).join(),
    ],
  );
  const any = () => {
    setHours(anyHours);
    setTrip(undefined);
  };
  const set = (next: IceHours) => {
    setHours(next);
    setTrip(undefined);
  };
  const failed =
    phone?.failed && !source ? "plans" : found.failed && !found.skates.length;
  const pending = !failed && (!source || (inside && found.pending));
  const shut = ice?.status === "off" || ice?.status === "unconfigured";
  const narrows =
    Number(filter.choice !== "all") + Number(filter.rinks.length > 0);
  const coverage =
    ice?.status === "available" && !failed
      ? iceCoverage(ice, {
          // The hours past the board's ends are not days to say anything about.
          from: onBoard(found.dates.from, days)
            ? found.dates.from
            : (days[0] as string),
          to: onBoard(found.dates.to, days)
            ? found.dates.to
            : (days.at(-1) as string),
          types:
            filter.choice === "all"
              ? ice.types
              : [filter.choice === "stick-puck" ? filter.choice : "drop-in"],
          rinks: filter.rinks,
          mode: "all",
        })
      : null;
  const again = (
    <Actions>
      <span hidden>
        <DetailsPlace />
      </span>
    </Actions>
  );

  const times = detail.value === "ice.times" && phone && (
    <PreferenceSheet
      phone={phone}
      page="times"
      close={() => detail.back("ice")}
    />
  );
  return {
    can,
    on,
    /** Turns Find ice on, with nothing open. */
    look() {
      phone?.refresh();
      detail.open("ice", openFields({}));
    },
    role,
    setRole,
    narrows,
    /** How many a choice of filters would list. */
    count: (of: CalendarFilters, as: IceRole) =>
      look(chosen(of, as)).filter(
        (s) => s.fits && (!month || monthOf(s.day) === monthOf(first)),
      ).length,
    visible: month ? listing.filter(({ day }) => day === first) : listing,
    byDay,
    marks: (day: string) => kept.get(day) ?? marksOf(day),
    /** The way there and back of the plans that the phone knows, by their id. */
    trips: new Map((snapshot?.plans ?? []).map((plan) => [plan.id, plan])),
    late: (key: string) => skates.some((s) => s.key === key && !s.fits),
    any,
    hours: {
      count: found.pending ? null : fitting.length,
      value: hours,
      set,
    } satisfies BoardHours,
    /** Whether the hours are narrowed, and the hours that a trip replaces. */
    trip: !!trip,
    ask: () => setAsking(true),
    pending,
    shut,
    notices:
      shut || !source ? null : (
        <>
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
          {!!source.snapshot.incomplete?.length && (
            <Trouble>Some plans couldn’t be refreshed</Trouble>
          )}
        </>
      ),
    hasNotices:
      !shut &&
      !!source &&
      (!!coverage || found.unchecked || !!source.snapshot.incomplete?.length),
    /** Why there is nothing, and the way on. */
    none(ways: {
      clear(): void;
      next(): void;
      today(): void;
      leave(): void;
    }): ReactNode {
      if (shut)
        return <IceShut off={ice?.status === "off"} close={ways.leave} />;
      if (failed === "plans")
        return (
          <div className="calendar-find-ice__failed">
            <Failure
              error={new Error("Couldn’t refresh your plans.")}
              retry={() => phone?.refresh()}
            />
          </div>
        );
      if (failed)
        return (
          <NoIce lines={["No rink", "times"]} name="Couldn’t refresh">
            <Button variant="primary" size="big" wide onClick={found.refetch}>
              Try again
            </Button>
            {again}
          </NoIce>
        );
      if (!inside && to)
        return (
          <NoIce lines={beyondWords(to, zone)} name="Nothing you can make">
            <Button variant="primary" size="big" wide onClick={ways.today}>
              Today
            </Button>
            {again}
          </NoIce>
        );
      const open = isAnyHours(hours) && !trip;
      const [lines, label, press] =
        narrows > 0
          ? [["No match"], "Clear filters", ways.clear]
          : open
            ? [
                ["No ice", month ? "that day" : "this week"],
                "Next 7 days",
                ways.next,
              ]
            : [["No ice", "then"], "Any time", any];
      return (
        <NoIce lines={lines as string[]} name="Nothing you can make">
          <Button
            variant="primary"
            size="big"
            wide
            onClick={press as () => void}
          >
            {label as string}
          </Button>
          {again}
        </NoIce>
      );
    },
    tasks: (choose: (day: string) => void) =>
      on && (
        <>
          {asking && source && (
            <IceHoursTask
              hours={hours}
              trip={trip}
              at={at}
              to={to}
              zone={zone}
              onHours={set}
              onTrip={(next) => {
                const board = tripBoard(first, month, next, zone);
                setTrip({ ...next, board });
                if (month || board !== first) choose(board);
              }}
              travel={() => {
                // On a phone its sheet takes this one's place; else it is a step here.
                if (!tabletMedia().matches) setAsking(false);
                detail.open("ice.times");
              }}
              close={() => setAsking(false)}
            >
              {times}
            </IceHoursTask>
          )}
          {!(asking && source) && times}
        </>
      ),
  };
}

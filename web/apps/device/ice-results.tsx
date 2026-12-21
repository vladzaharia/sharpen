import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { localDate } from "../../../src/local-time";
import {
  type Agenda,
  deviceKey,
  type Snapshot,
} from "../../../src/mobile/model";
import { useSessionClock } from "../../session-clock";
import { Button, Empty, Failure, Notice, Pending, SelectField } from "../../ui";
import {
  canPickIce,
  iceCoverage,
  iceName,
  iceRole,
  rinkListings,
} from "../calendar/ice-listings";
import { IceRow } from "../calendar/ice-pick";
import { iceQuery, type PlayerIce } from "../player/api";
import type { Phone } from "./context";
import {
  anyIce,
  changeIceChoice,
  fittingRoles,
  type IceChoice,
  type IceSearch,
  iceTrips,
  searchRinks,
} from "./ice-trips";
import type { Interval } from "./ice-window";
import { clock } from "./timeline";

type SearchOptions = { filter: IceSearch; refine: (next: IceSearch) => void };

function IceFilters({
  ice,
  filter,
  refine,
}: SearchOptions & { ice: PlayerIce }) {
  const sessions: { label: string; value: IceChoice }[] = [
    { label: "Any session", value: "all" },
    ...ice.types.map((kind) => ({ label: iceName(kind), value: kind })),
  ];
  if (ice.types.includes("drop-in")) {
    for (const role of ["skater", "goalie"] as const)
      sessions.push({
        label: `${iceName("drop-in")} · ${iceRole(role)}`,
        value: role,
      });
  }
  const multiple = filter.rinks.length > 1;
  const rinks = searchRinks(ice, filter.choice).map((a) => ({
    value: a.rinkId,
    label: a.name,
  }));
  if (multiple)
    rinks.unshift({
      label: `${filter.rinks.length} rinks`,
      value: ":selected",
    });
  return (
    <div className="trip-narrow">
      {(sessions.length > 2 || filter.choice !== "all") && (
        <SelectField
          label="Session type"
          hideLabel
          value={filter.choice}
          options={sessions}
          onValueChange={(value) => {
            const match = sessions.find((s) => s.value === value);
            if (match) refine(changeIceChoice(filter, ice, match.value));
          }}
        />
      )}
      {(rinks.length > 1 || filter.rinks.length > 0) && (
        <SelectField
          label="Rink"
          hideLabel
          value={multiple ? ":selected" : (filter.rinks[0] ?? "")}
          options={[{ label: "Any rink", value: "" }, ...rinks]}
          onValueChange={(value) => {
            if (value !== ":selected")
              refine({ ...filter, rinks: value ? [value] : [] });
          }}
        />
      )}
    </div>
  );
}

export type Source = { phone: Phone; agenda: Agenda; snapshot: Snapshot };
export function Results({
  phone,
  agenda,
  snapshot,
  window,
  filter,
  refine,
  widen,
}: Source & SearchOptions & { window: Interval; widen?: () => void }) {
  const { zone, guild } = agenda;
  const dates = {
    from: localDate(window.start / 1000, zone),
    to: localDate((window.end - 1) / 1000, zone),
  };
  const query = useQuery(iceQuery(guild, dates));
  const ice =
    query.isFetchedAfterMount && query.data?.guildId === guild
      ? query.data
      : undefined;
  const { settings, request } = phone;
  const now = useSessionClock(
    ice?.sessions ?? [],
    zone,
    ice?.serverClock,
    true,
  );
  const fits = useMemo(() => {
    if (!ice) return [];
    const listed = rinkListings(ice);
    // The feed groups by rink. Keep the next time first across all rinks.
    return ice.sessions
      .flatMap((s) => {
        if (s.mine || !canPickIce(s)) return [];
        const plan = {
          id: `ice-${deviceKey(s.rinkId, s.key)}`,
          kind: "ice" as const,
          title: s.title,
          place: s.rinkName,
          start: s.startsAt * 1000,
          end: s.endsAt * 1000,
          zone,
          confirmed: false,
          cancelled: false,
        };
        const options = iceTrips(s, plan, settings.trip, window, snapshot);
        if (!options.length) return [];
        return [{ plan, options, session: listed(s) }];
      })
      .sort((a, b) => a.plan.start - b.plan.start);
  }, [snapshot, settings.trip, ice, zone, window]);
  const [checked, setChecked] = useState<{
    list: typeof fits;
    busy?: Set<string>;
  }>();
  const check = phone.native && settings.check;
  const canCheck =
    phone.checkedAt === snapshot.at && phone.supports("conflicts");
  const unavailable = check && !canCheck && !phone.syncing;
  const checking =
    check && canCheck && fits.length > 0 && checked?.list !== fits;
  useEffect(() => {
    if (!checking) return;
    let current = true;
    async function read() {
      const busy = new Set<string>();
      const ranges = fits.flatMap((f) => f.options.map((o) => o.range));
      for (let i = 0; i < ranges.length; i += 128) {
        const result = await request("conflicts", {
          enabled: false,
          ranges: ranges.slice(i, i + 128),
        });
        if (!current) return;
        if (!result.ok || !result.busy) return setChecked({ list: fits });
        for (const id of result.busy) busy.add(id);
      }
      setChecked({ list: fits, busy });
    }
    void read();
    return () => {
      current = false;
    };
  }, [checking, fits, request]);
  if (query.isError || query.isPaused || ice?.status === "unavailable")
    return (
      <Failure
        error={new Error("Couldn’t load rink times.")}
        retry={() => void query.refetch()}
      />
    );
  if (
    fits.length &&
    (unavailable || (check && checked?.list === fits && !checked.busy))
  )
    return (
      <Failure
        error={new Error("Couldn’t check your calendars.")}
        retry={() => {
          setChecked(undefined);
          if (unavailable) phone.refresh();
        }}
      />
    );
  if (
    !ice ||
    (fits.length && check && (phone.syncing || checked?.list !== fits))
  )
    return <Pending />;
  if (ice.status !== "available")
    return (
      <Empty>
        {ice.status === "off" ? "Public ice is off." : "No rinks listed."}
      </Empty>
    );
  const busy =
    check && canCheck && checked?.list === fits ? checked.busy : undefined;
  const { choice, rinks } = filter;
  const narrowed = choice !== "all" || rinks.length > 0;
  const visible = fits.flatMap((f) => {
    if (rinks.length && !rinks.includes(f.session.rinkId)) return [];
    const result = fittingRoles(
      f.session,
      f.options.filter(({ range }) => range.start >= now * 1000),
      busy,
      choice,
    );
    return result ? [{ ...result, plan: f.plan }] : [];
  });

  const coverage = iceCoverage(ice, {
    ...dates,
    types:
      choice === "all"
        ? ice.types
        : [choice === "stick-puck" ? choice : "drop-in"],
    rinks,
    mode: "all",
  });
  return (
    <>
      {(narrowed || fits.length > 1) && (
        <IceFilters ice={ice} filter={filter} refine={refine} />
      )}
      {coverage && <Notice tone="warning">{coverage.label}</Notice>}
      {visible.length ? (
        <>
          <div className="trip-result-count" role="status">
            <strong>
              {visible.length} {visible.length === 1 ? "session" : "sessions"}
            </strong>
            {busy && <span>Calendar checked</span>}
          </div>
          <ul className="calendar-list">
            {visible.map(({ session, trips, plan }) => (
              <IceRow
                key={plan.id}
                session={session}
                now={now}
                serverClock={ice.serverClock}
                timeZone={ice.timeZone}
                tripTimes={
                  <div className="trip-fit">
                    {trips.map(({ range, role }) => (
                      <div key={range.id}>
                        {session.kind === "drop-in" && (
                          <strong>{iceRole(role)}</strong>
                        )}
                        <span>
                          Leave <b>{clock(plan, range.start)}</b>
                        </span>
                        <span>
                          Home <b>{clock(plan, range.end)}</b>
                        </span>
                      </div>
                    ))}
                  </div>
                }
              />
            ))}
          </ul>
        </>
      ) : (
        <Empty
          action={
            narrowed ? (
              <Button onClick={() => refine({ ...anyIce, day: filter.day })}>
                Clear filters
              </Button>
            ) : (
              widen && <Button onClick={widen}>Try 7 days</Button>
            )
          }
        >
          {narrowed
            ? "No sessions match these filters."
            : "No sessions fit these times."}
        </Empty>
      )}
    </>
  );
}

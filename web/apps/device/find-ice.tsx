import { Temporal } from "@js-temporal/polyfill";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { localDate, parseLocalTime } from "../../../src/local-time";
import {
  type Agenda,
  deviceKey,
  type Snapshot,
} from "../../../src/mobile/model";
import { useSessionClock } from "../../session-clock";
import {
  Button,
  Empty,
  Failure,
  Field,
  Fieldset,
  Form,
  Notice,
  Pending,
} from "../../ui";
import { iceRole } from "../calendar/ice-listings";
import { IceRow } from "../calendar/ice-pick";
import { iceQuery } from "../player/api";
import type { Phone } from "./context";
import { fittingRoles, iceTrips } from "./ice-trips";
import { clock } from "./timeline";

type Source = { phone: Phone; agenda: Agenda; snapshot: Snapshot };
type Interval = { start: number; end: number };
function Results({
  phone,
  agenda,
  snapshot,
  window,
}: Source & { window: Interval }) {
  const { zone, guild } = agenda;
  const query = useQuery(
    iceQuery(guild, {
      from: localDate(window.start / 1000, zone),
      to: localDate((window.end - 1) / 1000, zone),
    }),
  );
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
  const fits = useMemo(
    () =>
      ice?.sessions.flatMap((s) => {
        if (s.mine || !s.canGo || (s.kind === "drop-in" && !s.goingAs.length))
          return [];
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
        const url = ice.arenas
          .find((a) => a.rinkId === s.rinkId)
          ?.listings.find((l) => l.kind === s.kind)?.url;
        const source =
          ice.areaName && ice.iceTimeZone && url
            ? { areaName: ice.areaName, timeZone: ice.iceTimeZone, url }
            : undefined;
        return [{ plan, options, session: { ...s, source } }];
      }) ?? [],
    [snapshot, settings, ice, zone, window],
  );
  const [checked, setChecked] = useState<{
    list: typeof fits;
    busy?: Set<string>;
  }>();
  const check = phone.native && settings.check;
  const canCheck =
    phone.checkedAt === snapshot.at && phone.supports("conflicts");
  const unavailable = check && !canCheck && !phone.syncing;
  useEffect(() => {
    if (!fits.length || !check || !canCheck) return;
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
  }, [check, fits, request, canCheck]);
  if (query.isError || query.isPaused || ice?.status === "unavailable")
    return (
      <Failure
        error={new Error("Couldn’t load rink times.")}
        retry={() => void query.refetch()}
      />
    );
  if (unavailable && fits.length)
    return (
      <Failure
        error={new Error("Couldn’t check your calendars.")}
        retry={phone.refresh}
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
  const visible = fits.flatMap((f) => {
    const result = fittingRoles(
      f.session,
      f.options.filter(({ range }) => range.start >= now * 1000),
      busy,
    );
    return result ? [{ ...result, plan: f.plan }] : [];
  });
  return (
    <>
      {check && fits.length > 0 && !busy && (
        <Notice tone="warning">Private calendars couldn’t be checked.</Notice>
      )}
      {visible.length ? (
        <ul className="calendar-list">
          {visible.map(({ session, trips, plan }) => (
            <li key={plan.id} className="trip-stack">
              {trips.map(({ range, role }) => (
                <b key={range.id}>
                  {session.kind === "drop-in" && `${iceRole(role)} · `}
                  Leave {clock(plan, range.start)} · Home{" "}
                  {clock(plan, range.end)}
                </b>
              ))}
              <ul className="calendar-list">
                <IceRow
                  fittingOnly
                  session={session}
                  now={now}
                  serverClock={ice.serverClock}
                  timeZone={ice.timeZone}
                />
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No available ice fits this trip.</Empty>
      )}
    </>
  );
}

export function FindIce(props: Source) {
  const {
    agenda: { zone },
    snapshot,
  } = props;
  const [window, search] = useState<Interval>();
  const [problem, setProblem] = useState("");
  const local = (ms: number) =>
    Temporal.Instant.fromEpochMilliseconds(ms)
      .toZonedDateTimeISO(zone)
      .toPlainDateTime()
      .toString({ smallestUnit: "minute" });
  const today = local(Math.ceil(snapshot.at / 60000) * 60000);
  const last = local(snapshot.to);
  const tomorrow = local(Math.min(snapshot.at + 86400000, snapshot.to));
  const zoneLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longGeneric",
  })
    .formatToParts(snapshot.at)
    .find((part) => part.type === "timeZoneName")?.value;
  const { drive, returning, parking } = props.phone.settings.trip;
  const when = (label: string, name: string, value: string) => (
    <Fieldset label={label}>
      <div className="trip-window">
        <Field label={<span className="sr-only">{label} date</span>}>
          <input
            type="date"
            name={`${name}-day`}
            min={today.slice(0, 10)}
            max={last.slice(0, 10)}
            defaultValue={value.slice(0, 10)}
            required
          />
        </Field>
        <Field label={<span className="sr-only">{label} time</span>}>
          <input
            type="time"
            name={`${name}-time`}
            defaultValue={value.slice(11)}
            required
          />
        </Field>
      </div>
    </Fieldset>
  );
  return (
    <div className="trip-stack">
      <p className="trip-explanation">
        See which sessions fit your day. Each trip includes {drive} min to the
        rink, {returning} min back, {parking} min to park each way and time to
        change.
      </p>
      <Form
        className="trip-stack"
        onChange={() => {
          search(undefined);
          setProblem("");
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          try {
            const get = (field: string) =>
              parseLocalTime(
                `${data.get(`${field}-day`)} ${data.get(`${field}-time`)}`,
                zone,
              ) * 1000;
            const start = get("start"),
              end = get("end");
            if (end <= snapshot.at)
              throw new Error("Choose a future return time.");
            if (end > snapshot.to)
              throw new Error("Choose an earlier return time.");
            if (start >= end) throw new Error("Choose a later return time.");
            if (end - start > 7 * 86400000)
              throw new Error("Choose up to seven days.");
            setProblem("");
            search({ start, end });
          } catch (e) {
            search(undefined);
            setProblem(
              e instanceof Error ? e.message : "Choose a different time.",
            );
          }
        }}
      >
        {when("Leave after", "start", today)}
        {when("Home by", "end", tomorrow)}
        <small className="trip-explanation">{zoneLabel} · Up to 7 days</small>
        <Button type="submit" variant="primary">
          {props.phone.native && props.phone.settings.check
            ? "Check calendar and ice"
            : "Check ice times"}
        </Button>
      </Form>
      {problem && <Notice tone="error">{problem}</Notice>}
      {window && <Results {...props} window={window} />}
    </div>
  );
}

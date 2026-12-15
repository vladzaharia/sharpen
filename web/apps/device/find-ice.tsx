import { Temporal } from "@js-temporal/polyfill";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { localDate, parseLocalTime } from "../../../src/local-time";
import {
  type Agenda,
  deviceKey,
  type Snapshot,
} from "../../../src/mobile/model";
import { Button, Empty, Failure, Field, Form, Notice, Pending } from "../../ui";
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
  const check = settings.check;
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
    const result = fittingRoles(f.session, f.options, busy);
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
                  session={session}
                  now={Math.floor(snapshot.at / 1000)}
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
  const today = local(snapshot.at);
  const end = local(snapshot.to);
  return (
    <div className="trip-stack">
      <Form
        className="trip-stack"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          try {
            const get = (field: string) =>
              parseLocalTime(String(data.get(field)).replace("T", " "), zone) *
              1000;
            const start = get("start"),
              end = get("end");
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
        <Field label="Free from">
          <input
            type="datetime-local"
            name="start"
            min={today}
            max={end}
            defaultValue={today}
            required
          />
        </Field>
        <Field label="Home by">
          <input
            type="datetime-local"
            name="end"
            min={today}
            max={end}
            defaultValue={local(Math.min(snapshot.at + 86400000, snapshot.to))}
            required
          />
        </Field>
        <Button type="submit" variant="primary">
          {props.phone.settings.check
            ? "Check calendar and ice"
            : "Check ice times"}
        </Button>
      </Form>
      {problem && <Notice tone="error">{problem}</Notice>}
      {window && <Results {...props} window={window} />}
    </div>
  );
}

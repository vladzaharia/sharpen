import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { localDate } from "../../../src/local-time";
import {
  type Agenda,
  deviceKey,
  type Snapshot,
} from "../../../src/mobile/model";
import { useSessionClock } from "../../session-clock";
import { useWorkspace } from "../../workspace";
import { fittingRoles, iceTrips } from "../device/ice-trips";
import type { Interval } from "../device/ice-window";
import { type Phone, usePhone } from "../device/phone-state";
import { type IceSession, iceQuery } from "../player/api";
import { useIceTrip } from "../player/trip";
import { canPickIce, rinkListings } from "./ice-listings";

export type Source = { phone: Phone; agenda: Agenda; snapshot: Snapshot };

const skatePlan = (s: IceSession, zone: string) => ({
  id: `ice-${deviceKey(s.rinkId, s.key)}`,
  kind: "ice" as const,
  title: s.title,
  place: s.rinkName,
  start: s.startsAt * 1000,
  end: s.endsAt * 1000,
  zone,
  confirmed: false,
  cancelled: false,
});

/** The role whose way there and back is said: the usual one, where it still fits. */
export const saidTrip = <T extends { role: IceSession["defaultAs"] }>(fit: {
  trips: T[];
  session: { defaultAs: IceSession["defaultAs"] };
}) =>
  fit.trips.find(({ role }) => role === fit.session.defaultAs) ?? fit.trips[0];

export type SkateTrip = {
  leave: number;
  back?: number;
  /** The other role that still fits, where its way there and back differs. */
  other?: { role: IceSession["defaultAs"]; leave: number; back: number };
};

/** The said trip in epoch seconds, with the other role's beside it. */
export function skateTrip(
  fit: NonNullable<ReturnType<typeof fittingRoles<IceSession>>>,
): SkateTrip | undefined {
  const said = saidTrip(fit);
  if (!said) return;
  const { start, end } = said.range;
  const other = fit.trips.find(
    ({ range }) => range.start !== start || range.end !== end,
  );
  return {
    leave: start / 1000,
    back: end / 1000,
    other: other && {
      role: other.role,
      leave: other.range.start / 1000,
      back: other.range.end / 1000,
    },
  };
}

/** When to leave and be home for one skate, in epoch seconds, worked out as Find ice does.
 * Only the phone app plans trips. */
export function useSkateTrip(session: IceSession): SkateTrip | undefined {
  const planned = useIceTrip(session);
  const phone = usePhone();
  const { guild } = useWorkspace();
  if (planned) return planned;
  if (!phone || phone.unavailable || phone.failed) return;
  const { agenda, snapshot, settings } = phone;
  if (!agenda || !snapshot || agenda.guild !== guild) return;
  if (!session.mine && !canPickIce(session)) return;
  const options = iceTrips(
    session,
    skatePlan(session, agenda.zone),
    settings.trip,
    { start: snapshot.at, end: Number.POSITIVE_INFINITY },
    // What is picked is in the plans itself and would clash with them.
    session.mine ? { at: snapshot.at, plans: [] } : snapshot,
  );
  const fit = fittingRoles(session, options);
  return fit && skateTrip(fit);
}

/** The skates of the days (none without a phone to plan for) that leave time for the way there and back, and what the phone's
 * calendars say about them. `taken` is a skate picked here: it stays in its place. */
export function useIceSearch(
  source: Source | undefined,
  window: Interval,
  taken?: string,
) {
  const { phone, agenda, snapshot } = source ?? {};
  const { zone, guild } = agenda ?? { zone: "UTC", guild: "" };
  const { start, end } = window;
  const dates = {
    from: localDate(start / 1000, zone),
    to: localDate((end - 1) / 1000, zone),
  };
  const query = useQuery({ ...iceQuery(guild, dates), enabled: !!source });
  const ice =
    source && query.isFetchedAfterMount && query.data?.guildId === guild
      ? query.data
      : undefined;
  const { settings, request } = phone ?? {};
  const trip = settings?.trip;
  const now = useSessionClock(
    ice?.sessions ?? [],
    zone,
    ice?.serverClock,
    true,
  );
  const skates = useMemo(() => {
    if (!ice || !snapshot || !trip) return [];
    const listed = rinkListings(ice);
    // The feed groups by rink. Keep the next time first across all rinks.
    return ice.sessions
      .flatMap((s) => {
        const own = s.mine && s.key === taken;
        if (!own && (s.mine || !canPickIce(s))) return [];
        const plan = skatePlan(s, zone);
        const options = iceTrips(
          s,
          plan,
          trip,
          { start, end },
          own ? { at: snapshot.at, plans: [] } : snapshot,
        );
        if (!options.length) return [];
        return [{ plan, options, own, session: listed(s) }];
      })
      .sort((a, b) => a.plan.start - b.plan.start);
  }, [snapshot, trip, ice, zone, start, end, taken]);

  const [checked, setChecked] = useState<{
    list: typeof skates;
    busy?: Set<string>;
  }>();
  const check = !!phone?.native && !!settings?.check;
  const canCheck =
    !!phone && phone.checkedAt === snapshot?.at && phone.supports("conflicts");
  const unavailable = check && !canCheck && !phone.syncing;
  const checking =
    check && canCheck && skates.length > 0 && checked?.list !== skates;
  useEffect(() => {
    if (!checking || !request) return;
    let current = true;
    const ask = request;
    async function read() {
      const busy = new Set<string>();
      const ranges = skates.flatMap((f) => f.options.map((o) => o.range));
      for (let i = 0; i < ranges.length; i += 128) {
        const result = await ask("conflicts", {
          enabled: false,
          ranges: ranges.slice(i, i + 128),
        });
        if (!current) return;
        if (!result.ok || !result.busy) return setChecked({ list: skates });
        for (const id of result.busy) busy.add(id);
      }
      setChecked({ list: skates, busy });
    }
    void read();
    return () => {
      current = false;
    };
  }, [checking, skates, request]);

  const failed =
    !!source &&
    (query.isError || query.isPaused || ice?.status === "unavailable");
  const unchecked =
    skates.length > 0 &&
    (unavailable || (check && checked?.list === skates && !checked.busy));
  return {
    ice,
    now,
    dates,
    skates,
    failed,
    refetch: () => void query.refetch(),
    pending:
      !ice ||
      (skates.length > 0 &&
        check &&
        !unchecked &&
        (!!phone?.syncing || checked?.list !== skates)),
    /** The phone's calendars gave no answer. */
    unchecked,
    checkAgain() {
      setChecked(undefined);
      if (unavailable) phone?.refresh();
    },
    busy:
      check && canCheck && checked?.list === skates ? checked.busy : undefined,
  };
}

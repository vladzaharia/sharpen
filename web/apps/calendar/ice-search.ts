import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { localDate } from "../../../src/local-time";
import {
  type Agenda,
  deviceKey,
  type Snapshot,
} from "../../../src/mobile/model";
import { useSessionClock } from "../../session-clock";
import { iceTrips } from "../device/ice-trips";
import type { Interval } from "../device/ice-window";
import type { Phone } from "../device/phone-state";
import { iceQuery } from "../player/api";
import { canPickIce, rinkListings } from "./ice-listings";

export type Source = { phone: Phone; agenda: Agenda; snapshot: Snapshot };

/** The skates of the days that leave time for the way there and back, and what the phone's
 * calendars say about them. `taken` is a skate picked here: it stays in its place. */
export function useIceSearch(
  { phone, agenda, snapshot }: Source,
  window: Interval,
  taken?: string,
) {
  const { zone, guild } = agenda;
  const { start, end } = window;
  const dates = {
    from: localDate(start / 1000, zone),
    to: localDate((end - 1) / 1000, zone),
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
  const skates = useMemo(() => {
    if (!ice) return [];
    const listed = rinkListings(ice);
    // The feed groups by rink. Keep the next time first across all rinks.
    return ice.sessions
      .flatMap((s) => {
        const own = s.mine && s.key === taken;
        if (!own && (s.mine || !canPickIce(s))) return [];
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
        const options = iceTrips(
          s,
          plan,
          settings.trip,
          { start, end },
          own ? { at: snapshot.at, plans: [] } : snapshot,
        );
        if (!options.length) return [];
        return [{ plan, options, own, session: listed(s) }];
      })
      .sort((a, b) => a.plan.start - b.plan.start);
  }, [snapshot, settings.trip, ice, zone, start, end, taken]);

  const [checked, setChecked] = useState<{
    list: typeof skates;
    busy?: Set<string>;
  }>();
  const check = phone.native && settings.check;
  const canCheck =
    phone.checkedAt === snapshot.at && phone.supports("conflicts");
  const unavailable = check && !canCheck && !phone.syncing;
  const checking =
    check && canCheck && skates.length > 0 && checked?.list !== skates;
  useEffect(() => {
    if (!checking) return;
    let current = true;
    async function read() {
      const busy = new Set<string>();
      const ranges = skates.flatMap((f) => f.options.map((o) => o.range));
      for (let i = 0; i < ranges.length; i += 128) {
        const result = await request("conflicts", {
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
    query.isError || query.isPaused || ice?.status === "unavailable";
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
        (phone.syncing || checked?.list !== skates)),
    /** The phone's calendars gave no answer. */
    unchecked,
    checkAgain() {
      setChecked(undefined);
      if (unavailable) phone.refresh();
    },
    busy:
      check && canCheck && checked?.list === skates ? checked.busy : undefined,
  };
}

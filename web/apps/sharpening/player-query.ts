import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { type EventRoster, profileQuery } from "../../client";

/**
 * A roster selection and a label must agree with the same fresh player read.
 * A new outcome retires the old editor. Other live changes refresh its facts
 * in place so a draft for a different skater isn't lost.
 */
export function useWorkProfile(
  guild: string,
  player: string,
  event?: EventRoster,
  fromRoster = false,
) {
  const selected = event?.reservations.find((r) => r.user_id === player);
  const walkIn = event?.walkups.find((work) => work.user_id === player);
  const revision = [
    selected?.slot,
    selected?.completed_at,
    selected?.outcome,
    selected?.actual_hollow_id,
    selected?.actual_cycles_per_blade,
    selected?.actual_pairs,
    walkIn?.created_at,
  ].join(":");
  const active =
    event?.status !== "cancelled" && (!fromRoster || (!!selected && !walkIn));
  const lookup = profileQuery(guild, player);
  const profile = useQuery({
    ...lookup,
    queryKey: [...lookup.queryKey, "reservation", event?.id ?? "", revision],
    enabled: active,
    gcTime: 0,
    staleTime: 0,
  });
  const before = useRef({ event, revision });
  const refresh = profile.refetch;
  useEffect(() => {
    if (
      active &&
      before.current.event !== event &&
      before.current.revision === revision
    )
      void refresh({ cancelRefetch: false });
    before.current = { event, revision };
  }, [event, revision, active, refresh]);
  const context = profile.data;
  const authorized =
    context?.operator &&
    context.guildId === guild &&
    context.profile.discord_id === player &&
    moduleOn(context, "sharpening");
  const booking = context?.profile.reservations.find(
    (r) => r.session_id === event?.id && !r.cancelled,
  );
  const confirmed =
    (!selected && !booking) ||
    Boolean(
      selected &&
        booking &&
        booking.slot === selected.slot &&
        booking.completed_at === selected.completed_at &&
        booking.outcome === selected.outcome &&
        booking.actual_hollow_id === selected.actual_hollow_id &&
        booking.actual_cycles_per_blade === selected.actual_cycles_per_blade &&
        booking.actual_pairs === selected.actual_pairs,
    );
  const changed =
    booking &&
    selected &&
    (booking.hollow_id !== selected.hollow_id ||
      booking.hollow_change !== selected.hollow_change)
      ? new Error("This reservation changed.")
      : null;
  return {
    selected,
    walkIn,
    revision,
    profile,
    booking,
    authorized,
    confirmed,
    changed,
  };
}

import type { Snapshot } from "../../../src/mobile/model";
import type { Phone } from "./context";
import { WAS_ON } from "./privacy";

type Alarm = { plan: string; time: number };
/** What the phone did for one account: now, or before the phone was cleared (`off`). */
export type WasOn = {
  off?: boolean;
  alerts?: boolean;
  calendar?: boolean;
  alarms?: Alarm[];
};
type Status = NonNullable<Phone["status"]>;

export function readWasOn(scope: string): WasOn | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(WAS_ON + scope) ?? "null");
    return value && typeof value === "object" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** What of it is still off, and can still be turned on. */
export function stillOff(was: WasOn, status: Status, now: number) {
  return {
    alerts: !!was.alerts && !status.alerts,
    calendar: !!was.calendar && !status.calendar,
    alarms: (was.alarms ?? []).filter(
      ({ plan, time }) =>
        time > now && !status.alarms?.some((alarm) => alarm.plan === plan),
    ),
  };
}

/** Only what the offer can still put back: an alarm needs its plan ahead. */
export function offerOf(
  was: WasOn | undefined,
  status: Status,
  snapshot: Snapshot,
) {
  if (!was?.off) return;
  const off = stillOff(was, status, snapshot.at);
  const alarms = off.alarms.filter(({ plan }) =>
    snapshot.plans.some((p) => p.id === plan && !p.cancelled),
  );
  return off.alerts || off.calendar || alarms.length
    ? { ...off, alarms }
    : undefined;
}

export function offWords(offer: NonNullable<ReturnType<typeof offerOf>>) {
  const names = [
    offer.alerts && "alerts",
    offer.alarms.length && "alarms",
    offer.calendar && "calendar",
  ].filter((name): name is string => !!name);
  const last = names.pop() as string;
  const list = names.length ? `${names.join(", ")} and ${last}` : last;
  const one = list === "calendar";
  return `${list[0]?.toUpperCase()}${list.slice(1)} ${one ? "is" : "are"} off since you signed in.`;
}

/**
 * Keeps the record level with the phone. After a clear it holds what was on
 * until each has been turned on again, and only then follows the phone.
 */
export function noteOn(scope: string, status: Status, now: number) {
  if (status.alerts === undefined && status.calendar === undefined) return;
  const was = readWasOn(scope);
  let next: WasOn = {
    alerts: status.alerts ?? was?.alerts,
    calendar: status.calendar ?? was?.calendar,
    alarms:
      status.alarms?.map(({ plan, time }) => ({ plan, time })) ?? was?.alarms,
  };
  if (was?.off) {
    const off = stillOff(was, status, now);
    if (off.alerts || off.calendar || off.alarms.length)
      next = { off: true, ...off };
  }
  try {
    if (next.alerts || next.calendar || next.alarms?.length)
      localStorage.setItem(WAS_ON + scope, JSON.stringify(next));
    else localStorage.removeItem(WAS_ON + scope);
  } catch {
    // Without storage there is nothing to offer later.
  }
}

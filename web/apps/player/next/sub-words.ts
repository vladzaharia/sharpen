import { clock, dayKey, weekday } from "../shared";

/** The question at poster size, and what is left of it when it is over. */
export const SUB_ASKED = ["Can you", "sub?"];
export const SUB_ENDED = {
  taken: ["Spot", "taken"],
  closed: ["Invite", "closed"],
};

/** A turn ends before the invitation does. */
export const subLimit = (ask: { until: number; closesAt: number }) =>
  ask.until < ask.closesAt ? "Your turn until" : "Answer by";

/** Until when an answer counts. */
export function subDeadline(
  ask: { until: number; closesAt: number },
  now: number,
  zone: string,
) {
  const { until } = ask;
  const day =
    dayKey(until, zone) === dayKey(now, zone) ? "" : `${weekday(until, zone)} `;
  return `${subLimit(ask)} ${day}${clock(until, zone)}`;
}

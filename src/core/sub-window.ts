import { ASK_STOP_BEFORE } from "../team/timing";
import { clock, gameDateTime } from "./game-clock";

/** A window is for games with puck drop before its end. A moved game can
 * leave that window even while a captain has the original list open. */
export function subWindowOpen(
  until: number | null | undefined,
  startsAt: number,
  now: number,
) {
  return (
    !!until &&
    now < until &&
    startsAt < until &&
    now < startsAt - ASK_STOP_BEFORE
  );
}

/** Offer tonight at ten on the club clock and a few elapsed-time choices.
 * Keep absolute instants in controls, including across a clock change. */
export function subWindows(now: number, zone: string, active?: number) {
  const today = gameDateTime(now, zone).toPlainDate();
  const choices = new Set<number>();
  if (active && active > now) choices.add(active);
  try {
    const ten = today
      .toPlainDateTime("22:00")
      .toZonedDateTime(zone, { disambiguation: "reject" });
    const until = ten.epochMilliseconds / 1000;
    if (until > now + ASK_STOP_BEFORE) choices.add(until);
  } catch {
    // Where 10 PM is missing or ambiguous, offer only elapsed durations.
  }
  for (const hours of [2, 4, 8])
    choices.add(Math.floor(now / 60) * 60 + hours * 3600);
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "short",
  });
  return [...choices].map((until) => {
    const local = gameDateTime(until, zone);
    const prefix = local.toPlainDate().equals(today) ? "" : "Tomorrow ";
    const suffix =
      format.formatToParts(until * 1000).find((p) => p.type === "timeZoneName")
        ?.value ?? zone;
    return {
      until,
      label: `${prefix}${clock(until, zone, "context")} ${suffix}`,
    };
  });
}

import { awayZone, calendarTime } from "../../calendar/dates";
import { clock, dayKey, weekday } from "../shared";

/** The question at poster size, and what is left of it when it is over. */
export const SUB_ASKED = ["Can you", "sub?"];
export const SUB_ENDED = {
  taken: ["Spot", "taken"],
  closed: ["Invite", "closed"],
};

/** The two times that count, on the reader's own clock when it is not the rink's. */
export function hereTimes(
  ask: { until: number; closesAt: number },
  startsAt: number,
  zone: string,
  over: boolean,
) {
  const here = (at: number) =>
    calendarTime({ startsAt: at, timeZone: zone }).visitor;
  const [until, puck] = [here(ask.until), here(startsAt)];
  return {
    deadline: until && !over ? `Answer by ${until}` : null,
    puck: puck ? `Puck drop ${puck}` : null,
  };
}

/** "Answer by Fri 8:00 PM". */
export const subDeadline = (...ask: Parameters<typeof subBy>) =>
  `Answer by ${subBy(...ask)}`;

/** Until when an answer counts: the end of my turn, else of the invitation,
 * with the rink's zone when it is not the reader's. */
export function subBy(
  ask: { until: number; closesAt: number },
  now: number,
  zone: string,
  reader?: string,
) {
  const { until } = ask;
  const day =
    dayKey(until, zone) === dayKey(now, zone) ? "" : `${weekday(until, zone)} `;
  const away = awayZone(until, zone, reader);
  return `${day}${clock(until, zone)}${away ? ` ${away}` : ""}`;
}

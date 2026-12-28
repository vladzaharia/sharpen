import { EVENT_TO_SEND } from "../../../../src/copy";
import { dayAndTime, daysAway } from "../../../../src/core/game-clock";
import { clock } from "../../../team/format";
import { Notice } from "../../../ui";
import { reviewReason } from "../event-model";
import type { useTeamEvents } from "../events";

export type TeamEvents = ReturnType<typeof useTeamEvents>;

/** "8:45 PM" today, "Thu Dec 17, 8:45 PM" on any other day. */
export const momentWords = (seconds: number, now: number, zone: string) =>
  daysAway(seconds, now, zone) === 0
    ? clock(seconds, zone)
    : dayAndTime(seconds, now, zone);

/** What of the events needs a look, and the sheets they open. */
export function EventNotes({ events }: { events: TeamEvents }) {
  const check = events.rows.find(
    ({ event, pending }) =>
      !pending && !event.cancelled && reviewReason(event.game),
  );
  return (
    <>
      {check && (
        <Notice tone="warning">
          {reviewReason(check.event.game)}, check the event time
        </Notice>
      )}
      {events.pendingLink && (
        <Notice>Event link, {EVENT_TO_SEND.toLowerCase()}</Notice>
      )}
      {events.denied && events.failure}
      {events.layers}
    </>
  );
}

import { PartyPopper } from "lucide-react";
import { ListRow } from "../../../../packages/ui/src";
import {
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_TO_SEND,
} from "../../../../src/copy";
import { clock, dayLabel } from "../../../team/format";
import { Badge, Button, Notice } from "../../../ui";
import { reviewReason } from "../event-model";
import type { useTeamEvents } from "../events";

export type TeamEvents = ReturnType<typeof useTeamEvents>;

/** "8:45 PM" today, "Thu, Dec 17, 8:45 PM" on any other day. */
export const momentWords = (seconds: number, now: number, zone: string) =>
  dayLabel(seconds, zone) === dayLabel(now, zone)
    ? clock(seconds, zone)
    : `${dayLabel(seconds, zone)}, ${clock(seconds, zone)}`;

/** One gathering of the team, with who is coming and the way to change it. */
export function EventRow({
  events,
  row: { event, pending },
  at,
}: {
  events: TeamEvents;
  row: TeamEvents["rows"][number];
  at: (seconds: number) => string;
}) {
  return (
    <ListRow
      lead={<PartyPopper aria-hidden />}
      name={`${event.title}, ${at(event.startsAt)}`}
      meta={
        pending ? (
          EVENT_TO_SEND
        ) : event.cancelled ? (
          <Badge>{EVENT_CANCELLED_BADGE}</Badge>
        ) : event.counts ? (
          `${event.counts.in} going`
        ) : undefined
      }
      open={
        pending || event.cancelled ? undefined : (
          <button type="button" onClick={() => events.replies(event.id)} />
        )
      }
      action={
        event.cancelled ? undefined : (
          <Button
            aria-label={`${EVENT_EDIT} ${event.title}`}
            aria-haspopup="dialog"
            disabled={pending}
            onClick={() => events.edit(event.id)}
          >
            {EVENT_EDIT_ROW}
          </Button>
        )
      }
    />
  );
}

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
          {reviewReason(check.event.game)} · Check the event time
        </Notice>
      )}
      {events.pendingLink && <Notice>Event link · {EVENT_TO_SEND}</Notice>}
      {events.denied && events.failure}
      {events.layers}
    </>
  );
}

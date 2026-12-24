import { PartyPopper } from "lucide-react";
import { ListRow } from "../../../../packages/ui/src";
import {
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_TO_SEND,
} from "../../../../src/copy";
import { dayAndTime, daysAway } from "../../../../src/core/game-clock";
import { eventRinkGuide } from "../../../../src/core/rink-guides";
import { RinkPlace } from "../../../rinks/place";
import { Styles } from "../../../shell/styles";
import { clock, dayLabel, plural } from "../../../team/format";
import { Badge, Button, Notice } from "../../../ui";
import { CalendarTime } from "../../calendar/row";
import { reviewReason } from "../event-model";
import type { useTeamEvents } from "../events";
import styles from "./event-row.css?url";

export type TeamEvents = ReturnType<typeof useTeamEvents>;

/** "8:45 PM" today, "Thu Dec 17, 8:45 PM" on any other day. */
export const momentWords = (seconds: number, now: number, zone: string) =>
  daysAway(seconds, now, zone) === 0
    ? clock(seconds, zone)
    : dayAndTime(seconds, now, zone);

/** One gathering of the team, with who is coming and the way to change it. */
export function EventRow({
  events,
  row: { event, pending },
  now,
  zone,
}: {
  events: TeamEvents;
  row: TeamEvents["rows"][number];
  now: number;
  zone: string;
}) {
  const { startsAt, endsAt, place, counts } = event;
  return (
    <ListRow
      className="gd-event-row"
      lead={<PartyPopper aria-hidden />}
      name={event.title}
      meta={
        <>
          <Styles href={styles} />
          <CalendarTime
            startsAt={startsAt}
            endsAt={endsAt}
            timeZone={zone}
            showDate={
              dayLabel(startsAt, Date.now() / 1000, zone) !==
              dayLabel(now, Date.now() / 1000, zone)
            }
          />
          {place && (
            <span className="gd-event-row__line">
              {eventRinkGuide(place) ? (
                <RinkPlace rink={place}>{place}</RinkPlace>
              ) : (
                place
              )}
            </span>
          )}
          <span className="gd-event-row__line">
            {pending ? (
              EVENT_TO_SEND
            ) : event.cancelled ? (
              <Badge>{EVENT_CANCELLED_BADGE}</Badge>
            ) : (
              counts && `${plural(counts.in, "player")} in`
            )}
          </span>
        </>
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

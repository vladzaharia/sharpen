import {
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_TO_SEND,
} from "../../../src/copy";
import { eventRinkGuide } from "../../../src/core/rink-guides";
import { RinkPlace } from "../../rinks/event";
import { dayLabel, plural } from "../../team/format";
import { Badge, Button } from "../../ui";
import { CalendarRow } from "../calendar/row";
import type { EventRow } from "./events";

/** A gathering keeps its own date and answers, including when the linked game moves. */
export function RallyEventRow({
  row: { event, pending },
  zone,
  now,
  onEdit,
  teamName,
  onReplies,
}: {
  row: EventRow;
  zone: string;
  now: number;
  onEdit: () => void;
  teamName?: string;
  onReplies?: () => void;
}) {
  const { startsAt, endsAt, counts } = event;
  const answers = counts && `${plural(counts.in, "player")} in`;
  return (
    <CalendarRow
      startsAt={startsAt}
      endsAt={endsAt}
      timeZone={zone}
      now={now}
      title={event.title}
      team={teamName}
      place={event.place}
      placeAction={
        event.place &&
        eventRinkGuide(event.place) && (
          <RinkPlace rink={event.place}>{event.place}</RinkPlace>
        )
      }
      action={
        !event.cancelled && (
          <Button
            disabled={pending}
            aria-label={`${EVENT_EDIT} ${event.title} · ${dayLabel(startsAt, zone)}`}
            onClick={onEdit}
          >
            {EVENT_EDIT_ROW}
          </Button>
        )
      }
    >
      <div className="gd-event-actions">
        {pending ? (
          <span>
            <Badge>{EVENT_TO_SEND}</Badge>
          </span>
        ) : event.cancelled ? (
          <span>
            <Badge>{EVENT_CANCELLED_BADGE}</Badge>
          </span>
        ) : onReplies ? (
          <Button
            variant="quiet"
            className="gd-event-replies"
            onClick={onReplies}
            aria-label={`${answers || "Replies"} · ${event.title}`}
          >
            {answers || "Replies"}
          </Button>
        ) : (
          answers && <span>{answers}</span>
        )}
      </div>
    </CalendarRow>
  );
}

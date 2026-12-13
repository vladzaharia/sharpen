import { Link } from "@tanstack/react-router";
import {
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_TO_SEND,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import type { Search } from "../../router";
import { dayLabel, plural } from "../../team/format";
import { Badge, Button } from "../../ui";
import { CalendarRow } from "../calendar/row";
import type { EventRow } from "./events";
import { gameLink } from "./game-links";

/** A gathering keeps its own date and answers, including when the linked game moves. */
export function RallyEventRow({
  row: { event, pending },
  zone,
  now,
  onEdit,
  teamName,
  onReplies,
  calendar,
}: {
  row: EventRow;
  zone: string;
  now: number;
  onEdit: () => void;
  teamName?: string;
  onReplies?: () => void;
  calendar?: {
    guild: string;
    search: Search;
    team: { id: string; name: string };
  };
}) {
  const { startsAt, endsAt, game, counts } = event;
  const answers = counts && `${plural(counts.in, "player")} in`;
  const relation =
    game &&
    (game.kind === "practice"
      ? "practice"
      : game.opponent || OPPONENT_FALLBACK);
  return (
    <CalendarRow
      startsAt={startsAt}
      endsAt={endsAt}
      timeZone={zone}
      now={now}
      title={event.title}
      team={calendar?.team.name ?? teamName}
      place={event.place}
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
        {calendar && game && (
          <Link
            className="calendar-related"
            {...gameLink(
              calendar.search,
              calendar.guild,
              { id: game.id, teamId: calendar.team.id },
              "game",
              true,
            )}
          >
            {startsAt >= game.endsAt
              ? "After"
              : endsAt <= game.startsAt
                ? "Before"
                : "With"}{" "}
            {relation}
            {game.status === "cancelled"
              ? " · Cancelled"
              : game.status === "postponed"
                ? " · Postponed"
                : game.startsAt !== game.linkedStartsAt
                  ? " · Game moved"
                  : ""}
          </Link>
        )}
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

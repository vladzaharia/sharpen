import { Link } from "@tanstack/react-router";
import {
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_TO_SEND,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import { eventRinkGuide } from "../../../src/core/rink-guides";
import { RinkPlace } from "../../rinks/event";
import type { Search } from "../../router";
import { dayLabel, plural } from "../../team/format";
import { Badge, Button } from "../../ui";
import { EventOverview, useEventOverview } from "../calendar/event-overview";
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
  const detail = useEventOverview(event.id);
  const { startsAt, endsAt, counts } = event;
  const game = event.game?.id === event.gameId ? event.game : null;
  const linked =
    calendar &&
    game &&
    gameLink(
      calendar.search,
      calendar.guild,
      { id: game.id, teamId: calendar.team.id },
      "game",
      true,
    );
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
      link={calendar && !pending ? detail.title : undefined}
      team={calendar?.team.name ?? teamName}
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
        {linked && game && (
          <Link className="calendar-related" {...linked}>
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
      {calendar && detail.selected && (
        <EventOverview
          event={event}
          team={calendar.team.name}
          zone={zone}
          now={now}
          pending={pending}
          close={detail.close}
          link={
            linked
              ? (contents) => (
                  <Link className="calendar-next" {...linked}>
                    {contents}
                  </Link>
                )
              : undefined
          }
        />
      )}
    </CalendarRow>
  );
}

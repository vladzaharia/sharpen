import { ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import {
  EVENT_CANCELLED_BADGE,
  EVENT_TO_SEND,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import { dayLabel } from "../../../src/core/game-clock";
import { eventRinkGuide } from "../../../src/core/rink-guides";
import type { TeamEvent } from "../../../src/team/events";
import { UnderRinkGuide } from "../../rinks/browse";
import { EventRink } from "../../rinks/event";
import { Badge, focusAfterDialog, Sheet } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { calendarTime } from "./dates";

export function useEventOverview(id: string) {
  const detail = usePageDetail("replyEvent");
  const selected = detail.value === id;
  const opener = useRef<HTMLButtonElement>(null);
  // A pasted or reloaded link has no original button for Sheet to restore.
  const direct = useRef(selected);
  useEffect(() => {
    if (selected || !direct.current) return;
    direct.current = false;
    if (document.activeElement === document.body)
      return focusAfterDialog(() => opener.current);
  }, [selected]);
  const open = () => detail.open(id);
  return {
    selected,
    open,
    close: detail.close,
    title: (contents: ReactNode) => (
      <button type="button" aria-haspopup="dialog" ref={opener} onClick={open}>
        {contents}
      </button>
    ),
  };
}

export function eventCountsWords(counts: NonNullable<TeamEvent["counts"]>) {
  const parts = [
    counts.in && `${counts.in} in`,
    counts.maybe && `${counts.maybe} maybe`,
    counts.out && `${counts.out} out`,
  ];
  return parts.filter(Boolean).join(", ") || null;
}

/** A linked game provides a destination, never a meeting place or room.
 * The event retains its own time and replies if that game moves. */
export function EventOverview({
  event,
  team,
  zone,
  now,
  pending,
  busy,
  answer,
  close,
  footer,
  link,
}: {
  event: Omit<TeamEvent, "version">;
  team?: string;
  zone: string;
  now: number;
  pending?: boolean;
  busy?: boolean;
  answer?: string;
  close: () => void;
  footer?: ReactNode;
  link?: (contents: ReactNode) => ReactNode;
}) {
  const { startsAt, endsAt, place, game, counts, cancelled } = event;
  const { local, visitor } = calendarTime({ startsAt, endsAt, timeZone: zone });
  const guide = eventRinkGuide(place);
  const status = pending
    ? EVENT_TO_SEND
    : cancelled
      ? EVENT_CANCELLED_BADGE
      : now >= endsAt
        ? "Ended"
        : null;
  const replies =
    !cancelled && counts && (eventCountsWords(counts) ?? "No replies");
  return (
    <UnderRinkGuide>
      <Sheet
        title={event.title}
        className="calendar-details"
        onClose={close}
        busy={busy}
        footer={footer}
      >
        <div className="ice-summary">
          <strong>
            {dayLabel(startsAt, zone)} · {local}
          </strong>
          {visitor && <span>{visitor}</span>}
          <div className="calendar-event-meta">
            {team && <span>{team}</span>}
            {status && <Badge>{status}</Badge>}
          </div>
        </div>
        {place && place.trim().toLowerCase() !== guide?.name.toLowerCase() && (
          <strong>{place}</strong>
        )}
        {event.note && <p className="calendar-event-note">{event.note}</p>}
        {guide && <EventRink compact rink={place} />}
        {replies && (
          <div className="calendar-event-meta">
            <span>{replies}</span>
            {answer && <strong>Your reply · {answer}</strong>}
          </div>
        )}
        {game &&
          link?.(
            <>
              <span>
                {startsAt >= game.endsAt
                  ? "After"
                  : endsAt <= game.startsAt
                    ? "Before"
                    : "With"}{" "}
                {game.kind === "practice"
                  ? "practice"
                  : game.opponent || OPPONENT_FALLBACK}
                <small>
                  {dayLabel(game.startsAt, game.timeZone)} ·{" "}
                  {calendarTime(game).local}
                  {game.status === "cancelled"
                    ? " · Cancelled"
                    : game.status === "postponed"
                      ? " · Postponed"
                      : game.startsAt !== game.linkedStartsAt
                        ? " · Time changed"
                        : null}
                </small>
              </span>
              <ChevronRight size={17} aria-hidden />
            </>,
          )}
      </Sheet>
    </UnderRinkGuide>
  );
}

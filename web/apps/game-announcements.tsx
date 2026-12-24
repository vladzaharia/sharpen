import { Megaphone } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { Button } from "../../packages/ui/src";
import { dayLabel } from "../../src/core/game-clock";
import type { GameAnnouncement } from "../../src/team/announcements";
import { useChangeMotion } from "../brand/motion";
import { type Reader, useDismissal } from "./announcement-dismissal";
import { unreadAnnouncements } from "./announcement-notices";
import { calendarDay, calendarTime } from "./calendar/dates";

type Clock = { now: number; timeZone: string };

export function AnnouncementText({
  announcement,
  className = "game-announcement",
  now,
  timeZone,
}: Clock & { announcement: GameAnnouncement; className?: string }) {
  const { by, text, version, updatedAt } = announcement;
  const changed = useChangeMotion<HTMLParagraphElement>(version, "receipt");
  const today = calendarDay(now, timeZone) === calendarDay(updatedAt, timeZone);
  return (
    <div className={className}>
      <p ref={changed} dir="auto">
        {text}
      </p>
      <small>
        {by && (
          <>
            <bdi>{by}</bdi> ·{" "}
          </>
        )}
        <time dateTime={new Date(updatedAt * 1000).toISOString()}>
          {!today && `${dayLabel(updatedAt, Date.now() / 1000, timeZone)} · `}
          {
            calendarTime({
              startsAt: updatedAt,
              timeZone,
              deviceZone: timeZone,
            }).local
          }
        </time>
      </small>
    </div>
  );
}

function GameNotice({
  reader,
  notes,
  gameId,
  ...clock
}: Clock & {
  reader: Reader;
  notes: GameAnnouncement[];
  gameId: string;
}) {
  const { local, dismiss } = useDismissal(reader, gameId);
  const pending = unreadAnnouncements(notes, local);
  const current = pending[0];
  const description = useId();
  const body = useRef<HTMLDivElement>(null);
  const version = current && JSON.stringify([current.id, current.version]);
  // One line until asked for; a new message starts as one line again.
  const [opened, setOpened] = useState<string>();
  const open = opened === version;

  // When a poll supersedes the button during a press, focus the replacement
  // message. A held Space or Enter must never dismiss an unseen revision.
  const attachButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button === document.activeElement)
        body.current?.focus({ preventScroll: true });
    };
  }, []);

  const attachNotice = useCallback((region: HTMLElement | null) => {
    if (!region) return;
    const page = region.closest<HTMLElement>("main");
    return () => {
      if (region.contains(document.activeElement))
        page?.focus({ preventScroll: true });
    };
  }, []);

  if (!current) return null;

  return (
    <section
      className="game-notice"
      data-tour-silent=""
      data-open={open || undefined}
      aria-label="Game announcement"
      ref={attachNotice}
    >
      <Megaphone aria-hidden />
      <div
        className="game-notice__body"
        id={description}
        ref={body}
        role="status"
        aria-atomic="true"
        tabIndex={-1}
      >
        <span className="sr-only">Announcement</span>
        {(open ? pending : [current]).map((note) => (
          <AnnouncementText
            key={note.id}
            className="game-notice__message"
            announcement={note}
            {...clock}
          />
        ))}
      </div>
      <Button
        variant="quiet"
        aria-expanded={open}
        aria-controls={description}
        onClick={() => setOpened(open ? undefined : version)}
      >
        {open ? "Less" : "Read"}
      </Button>
      {/* Replacing the actual button cancels a press begun on an earlier edit. */}
      <Button
        key={version}
        ref={attachButton}
        aria-describedby={description}
        variant="quiet"
        onClick={() => void dismiss(current)}
      >
        Dismiss
      </Button>
    </section>
  );
}

const forTeam = (
  announcements: readonly GameAnnouncement[] | undefined,
  gameId: string,
) =>
  announcements?.filter(
    (note) =>
      note.gameId === gameId && note.audience === "team" && note.text.trim(),
  ) ?? [];

/** Only the notice of an unread announcement, for a page that lists them its own way. */
export function AnnouncementNotice({
  gameId,
  reader,
  announcements,
  ...clock
}: Clock & {
  gameId: string;
  reader: Reader;
  announcements?: readonly GameAnnouncement[];
}) {
  const notes = forTeam(announcements, gameId);
  return reader.viewer && notes.length > 0 ? (
    <GameNotice
      key={JSON.stringify([reader.guild, reader.viewer, reader.team, gameId])}
      reader={reader}
      gameId={gameId}
      notes={notes}
      {...clock}
    />
  ) : null;
}

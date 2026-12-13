import type { ReactNode } from "react";
import { dayLabel } from "../../src/core/game-clock";
import type { GameAnnouncement } from "../../src/team/announcements";
import { useChangeMotion } from "../brand/motion";
import { calendarDay, calendarTime } from "./calendar/dates";
import styles from "./game-announcements.css?url";

type Clock = { now: number; timeZone: string };

export function AnnouncementText({
  announcement,
  now,
  timeZone,
}: Clock & { announcement: GameAnnouncement }) {
  const { by, text, version, updatedAt } = announcement;
  const changed = useChangeMotion<HTMLParagraphElement>(version, "receipt");
  const today = calendarDay(now, timeZone) === calendarDay(updatedAt, timeZone);
  return (
    <div className="game-announcement">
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
          {!today && `${dayLabel(updatedAt, timeZone)} · `}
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

/** Workshop supplies newest change first, including edits in the same second.
 * Home can link to the rest. Only Rally supplies writing controls. */
export function GameAnnouncements({
  gameId,
  announcements,
  more,
  add,
  options,
  ...clock
}: Clock & {
  gameId: string;
  announcements?: readonly GameAnnouncement[];
  more?: ReactNode;
  add?: ReactNode;
  options?: (announcement: GameAnnouncement) => ReactNode;
}) {
  const notes =
    announcements?.filter(
      (note) => note.gameId === gameId && note.audience === "team",
    ) ?? [];
  if (!notes.length && !add) return null;
  return (
    <section className="game-announcements">
      <link rel="stylesheet" href={styles} precedence="game-announcements" />
      <header>
        <h2>{notes.length === 1 ? "Announcement" : "Announcements"}</h2>
        {add}
      </header>
      {notes.length > 0 && (
        <ul>
          {(more ? notes.slice(0, 1) : notes).map((note) => (
            <li key={note.id}>
              <AnnouncementText announcement={note} {...clock} />
              {options?.(note)}
            </li>
          ))}
        </ul>
      )}
      {notes.length > 1 && more}
    </section>
  );
}

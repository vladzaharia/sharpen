import {
  type QueryKey,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Megaphone } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button, clearToasts, toast } from "../../packages/ui/src";
import { dayLabel } from "../../src/core/game-clock";
import type { GameAnnouncement } from "../../src/team/announcements";
import { useChangeMotion } from "../brand/motion";
import { ApiError, post, workspaceKey } from "../client";
import {
  type AnnouncementVersion,
  acknowledged,
  unreadAnnouncements,
} from "./announcement-notices";
import { calendarDay, calendarTime } from "./calendar/dates";
import { BlockButton } from "./people-blocks";
import { scrollerOf, viewOf } from "./scroller";

/** What takes the focus when a notice leaves with it. */
const pageIn = (frame: HTMLElement) =>
  frame.matches(".app") ? frame.querySelector<HTMLElement>(".app-page") : frame;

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

export type Reader = {
  guild: string;
  team: string;
  viewer: string;
  csrf: string;
  queryKey: QueryKey;
};

/** What the reader has not dismissed yet, newest first, and how to dismiss it. */
export function useUnread(
  reader: Reader,
  gameId: string,
  notes: readonly GameAnnouncement[],
) {
  const client = useQueryClient();
  const { guild, viewer, team, csrf, queryKey } = reader;
  // The workspace clears this memory on account or grant changes. No text,
  // credentials or operations go to persistent storage or the offline queue.
  const key = [
    ...workspaceKey(guild),
    "dismissed-announcements",
    viewer,
    team,
    gameId,
  ];
  const { data: local = [] } = useQuery<AnnouncementVersion[]>({
    queryKey: key,
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const scope = JSON.stringify(key);

  async function dismiss(note: GameAnnouncement) {
    const seen = client.getQueryData<AnnouncementVersion[]>(key) ?? [];
    if (acknowledged(note, seen)) return;
    client.setQueryData(key, [...seen, { id: note.id, version: note.version }]);
    if (!navigator.onLine) return;
    const refresh = () => client.invalidateQueries({ queryKey, exact: true });
    try {
      const result = await post<{ dismissed: boolean }>(
        "/api/announcements/dismiss",
        guild,
        csrf,
        {
          team,
          gameId,
          announcementId: note.id,
          expectedVersion: note.version,
        },
      );
      if (!result.dismissed) await refresh();
    } catch (error) {
      if (
        error instanceof ApiError &&
        [401, 403, 404, 409].includes(error.status)
      ) {
        await refresh();
      } else if (
        client.getQueryCache().find({ queryKey: key })?.getObserversCount()
      ) {
        toast("Dismissed for this visit.", "neutral", scope);
      }
    }
  }

  return { unread: unreadAnnouncements(notes, local), dismiss, scope };
}

function GameNotice({
  reader,
  notes,
  gameId,
  frame,
  ...clock
}: Clock & {
  reader: Reader;
  notes: GameAnnouncement[];
  gameId: string;
  frame: HTMLElement;
}) {
  const { unread: pending, dismiss, scope } = useUnread(reader, gameId, notes);
  const current = pending[0];
  const description = useId();
  const body = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLElement>(null);
  const height = useRef(0);
  const [scrollable, setScrollable] = useState(false);
  const version = current && JSON.stringify([current.id, current.version]);
  useLayoutEffect(() => () => clearToasts(scope), [scope]);

  useLayoutEffect(() => {
    const content = body.current;
    const region = popup.current;
    if (!version || !content || !region) {
      height.current = 0;
      return;
    }
    content.scrollTop = 0;
    const root = document.documentElement.style;
    const measure = () => {
      setScrollable(content.scrollHeight > content.clientHeight);
      const growth = region.offsetHeight - height.current;
      height.current = region.offsetHeight;
      root.setProperty("--game-notice-height", `${height.current}px`);
      // A new message may shorten the page under a focused RSVP. Only
      // scroll a control that was visible before the notice grew.
      if (growth <= 0) return;
      const page = scrollerOf(pageIn(frame));
      const focus = page?.querySelector<HTMLElement>(":focus-visible");
      if (!page || !focus) return;
      const target = focus.closest("label") ?? focus;
      const bounds = target.getBoundingClientRect();
      const { bottom } = viewOf(page);
      if (bounds.bottom > bottom && bounds.top < bottom + growth)
        target.scrollIntoView({ block: "nearest", behavior: "instant" });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    observer.observe(content);
    measure();
    return () => {
      observer.disconnect();
      root.removeProperty("--game-notice-height");
    };
  }, [version, frame]);

  // When a poll supersedes the button during a press, focus the replacement
  // message. A held Space or Enter must never dismiss an unseen revision.
  const attachButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button === document.activeElement)
        body.current?.focus({ preventScroll: true });
    };
  }, []);

  const attachNotice = useCallback(
    (region: HTMLElement | null) => {
      popup.current = region;
      if (!region) return;
      return () => {
        if (region.contains(document.activeElement))
          pageIn(frame)?.focus({ preventScroll: true });
        popup.current = null;
      };
    },
    [frame],
  );

  if (!current) return null;

  return createPortal(
    <section
      className="game-notice"
      data-tour-silent=""
      aria-label="Game announcement"
      ref={attachNotice}
    >
      <div
        className="game-notice__body"
        id={description}
        ref={body}
        role="status"
        aria-atomic="true"
        tabIndex={scrollable ? 0 : -1}
      >
        <h2>
          <Megaphone size={18} aria-hidden />
          <span>Announcement{pending.length > 1 && " ·"}</span>
          {pending.length > 1 && <small>{pending.length - 1} more</small>}
        </h2>
        <AnnouncementText
          className="game-notice__message"
          announcement={current}
          {...clock}
        />
      </div>
      {/* Replacing the actual button cancels a press begun on an earlier edit. */}
      <Button
        key={version}
        ref={attachButton}
        aria-describedby={description}
        variant="primary"
        onClick={() => void dismiss(current)}
      >
        Dismiss
      </Button>
    </section>,
    frame,
  );
}

/** Workshop supplies newest change first, including edits in the same second.
 * Home can link to the rest. Only Rally supplies writing controls. */
export function GameAnnouncements({
  gameId,
  reader,
  announcements,
  more,
  add,
  options,
  ...clock
}: Clock & {
  gameId: string;
  reader?: Reader;
  announcements?: readonly GameAnnouncement[];
  more?: ReactNode;
  add?: ReactNode;
  options?: (announcement: GameAnnouncement) => ReactNode;
}) {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const attach = useCallback((section: HTMLElement | null) => {
    if (section)
      setFrame(section.closest<HTMLElement>(".app, .shell-shell__main"));
  }, []);
  const notes =
    announcements?.filter(
      (note) =>
        note.gameId === gameId && note.audience === "team" && note.text.trim(),
    ) ?? [];
  if (!notes.length && !add) return null;
  return (
    <section className="game-announcements" ref={attach}>
      <header>
        <h2>{notes.length === 1 ? "Announcement" : "Announcements"}</h2>
        {add}
      </header>
      {notes.length > 0 && (
        <ul>
          {(more ? notes.slice(0, 1) : notes).map((note) => (
            <li key={note.id}>
              <div className="game-announcement__details">
                <AnnouncementText announcement={note} {...clock} />
                {reader && note.canBlock && (
                  <BlockButton
                    guild={reader.guild}
                    name={note.by}
                    target={{
                      source: "announcement",
                      announcementId: note.id,
                      version: note.version,
                    }}
                  />
                )}
              </div>
              {options?.(note)}
            </li>
          ))}
        </ul>
      )}
      {notes.length > 1 && more}
      {reader?.viewer && frame && notes.length > 0 && (
        <GameNotice
          key={JSON.stringify([
            reader.guild,
            reader.viewer,
            reader.team,
            gameId,
          ])}
          reader={reader}
          frame={frame}
          gameId={gameId}
          notes={notes}
          {...clock}
        />
      )}
    </section>
  );
}
